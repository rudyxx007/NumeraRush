import {
  type Difficulty,
  MATCHMAKING_INITIAL_RANGE,
  MATCHMAKING_MAX_BOUNDED_RANGE,
  MATCHMAKING_RANGE_STEP,
  MATCHMAKING_STEP_INTERVAL_MS,
  MATCHMAKING_UNBOUNDED_AFTER_MS,
  type RoundCount,
} from '@numera/shared';

export interface QueueCandidate {
  userId: string;
  playerName: string;
  elo: number;
  difficulty: Difficulty;
  totalRounds: RoundCount;
  enqueuedAtMs: number;
}

/**
 * Current maximum Elo gap accepted for a queued player after waiting `waitedMs`.
 * Returns `null` once past `MATCHMAKING_UNBOUNDED_AFTER_MS` (matches any Elo).
 */
export function queueTolerance(waitedMs: number): number | null {
  const clamped = Math.max(0, waitedMs);
  if (clamped >= MATCHMAKING_UNBOUNDED_AFTER_MS) {
    return null;
  }
  const steps = Math.floor(clamped / MATCHMAKING_STEP_INTERVAL_MS);
  return Math.min(
    MATCHMAKING_MAX_BOUNDED_RANGE,
    MATCHMAKING_INITIAL_RANGE + steps * MATCHMAKING_RANGE_STEP,
  );
}

/**
 * Two active queued players match if they share the same table preset and their
 * Elo difference fits within the mutual effective tolerance window.
 */
export function canMatchCandidates(a: QueueCandidate, b: QueueCandidate, nowMs: number): boolean {
  if (a.userId === b.userId) return false;
  if (a.difficulty !== b.difficulty || a.totalRounds !== b.totalRounds) return false;

  const tolA = queueTolerance(nowMs - a.enqueuedAtMs);
  const tolB = queueTolerance(nowMs - b.enqueuedAtMs);

  // If both are unbounded, any Elo gap is permitted. If one is unbounded and the
  // newcomer is bounded, respect the newcomer's current tolerance so fresh
  // entrants are only matched across large gaps once their window widens too.
  const effectiveTolerance =
    tolA === null && tolB === null
      ? Number.POSITIVE_INFINITY
      : tolA === null
        ? (tolB as number)
        : tolB === null
          ? tolA
          : Math.min(tolA, tolB);

  return Math.abs(a.elo - b.elo) <= effectiveTolerance;
}

/**
 * Greedily pairs active candidates by closest Elo gap first, breaking ties by
 * longest wait time (`earliest enqueuedAtMs`).
 */
export function selectMatchPairs<T extends QueueCandidate>(
  candidates: readonly T[],
  nowMs: number,
): Array<[T, T]> {
  const edges: Array<{ a: T; b: T; diff: number; earliestWait: number }> = [];

  for (let i = 0; i < candidates.length; i += 1) {
    const a = candidates[i];
    if (!a) continue;
    for (let j = i + 1; j < candidates.length; j += 1) {
      const b = candidates[j];
      if (!b || !canMatchCandidates(a, b, nowMs)) continue;
      edges.push({
        a,
        b,
        diff: Math.abs(a.elo - b.elo),
        earliestWait: Math.min(a.enqueuedAtMs, b.enqueuedAtMs),
      });
    }
  }

  edges.sort((left, right) => {
    if (left.diff !== right.diff) return left.diff - right.diff;
    return left.earliestWait - right.earliestWait;
  });

  const matchedIds = new Set<string>();
  const pairs: Array<[T, T]> = [];
  for (const edge of edges) {
    if (matchedIds.has(edge.a.userId) || matchedIds.has(edge.b.userId)) continue;
    matchedIds.add(edge.a.userId);
    matchedIds.add(edge.b.userId);
    pairs.push([edge.a, edge.b]);
  }
  return pairs;
}
