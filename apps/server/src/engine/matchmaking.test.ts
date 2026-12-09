import { describe, expect, it } from 'vitest';
import {
  type QueueCandidate,
  canMatchCandidates,
  queueTolerance,
  selectMatchPairs,
} from './matchmaking';

function player(
  userId: string,
  elo: number,
  enqueuedAtMs = 0,
  overrides: Partial<QueueCandidate> = {},
): QueueCandidate {
  return {
    userId,
    playerName: userId,
    elo,
    difficulty: 'easy',
    totalRounds: 1,
    enqueuedAtMs,
    ...overrides,
  };
}

describe('matchmaking', () => {
  it('widens Elo tolerance linearly over wait time and removes bound at threshold', () => {
    expect(queueTolerance(0)).toBe(100);
    expect(queueTolerance(3999)).toBe(100);
    expect(queueTolerance(4000)).toBe(200);
    expect(queueTolerance(8000)).toBe(300);
    expect(queueTolerance(20_000)).toBe(600);
    expect(queueTolerance(24_000)).toBeNull();
  });

  it('matches active players within initial Elo window immediately', () => {
    const a = player('a', 1200, 1000);
    const b = player('b', 1280, 1000);
    expect(canMatchCandidates(a, b, 1000)).toBe(true);
    expect(selectMatchPairs([a, b], 1000)).toEqual([[a, b]]);
  });

  it('holds distant Elo players until both tolerances widen sufficiently', () => {
    const a = player('a', 1100, 0);
    const b = player('b', 1350, 0);
    expect(canMatchCandidates(a, b, 0)).toBe(false);
    expect(canMatchCandidates(a, b, 4000)).toBe(false);
    expect(canMatchCandidates(a, b, 8000)).toBe(true);
    expect(selectMatchPairs([a, b], 8000)).toEqual([[a, b]]);
  });

  it('never pairs across different difficulties, round counts, or identical userId', () => {
    const easy1 = player('a', 1200, 0, { difficulty: 'easy', totalRounds: 1 });
    const med1 = player('b', 1200, 0, { difficulty: 'medium', totalRounds: 1 });
    const easy3 = player('c', 1200, 0, { difficulty: 'easy', totalRounds: 3 });
    const dupA = player('a', 1200, 0, { difficulty: 'easy', totalRounds: 1 });
    expect(selectMatchPairs([easy1, med1, easy3, dupA], 0)).toEqual([]);
  });

  it('prefers the closest Elo pairing first and breaks ties by longest wait', () => {
    const p1 = player('p1', 1200, 5000);
    const p2 = player('p2', 1290, 1000);
    const p3 = player('p3', 1215, 6000);
    const pairs = selectMatchPairs([p1, p2, p3], 6000);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.map((p) => p.userId)).toEqual(['p1', 'p3']);
  });
});
