import type { Difficulty } from '@numera/shared';
import { type GeneratedPuzzle, generatePuzzle } from './puzzle-generator';

/** UTC calendar day, e.g. "2026-12-09". Every player sees the same puzzle. */
export function dayKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * FNV-1a hash seeded into mulberry32, so `dailyPuzzle(day, tier)` is stable on
 * every process and every restart for the same day and tier.
 */
export function seededRandom(seed: string): () => number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  let state = hash >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const cache = new Map<string, GeneratedPuzzle>();

/** Deterministic puzzle for one UTC day. Cached because generation is not free. */
export function dailyPuzzle(day: string, difficulty: Difficulty): GeneratedPuzzle {
  const key = `${day}:${difficulty}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const puzzle = generatePuzzle(difficulty, seededRandom(key));
  if (cache.size >= 32) cache.clear();
  cache.set(key, puzzle);
  return puzzle;
}
