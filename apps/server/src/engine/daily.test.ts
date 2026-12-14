import { describe, expect, it } from 'vitest';
import { dailyPuzzle, dayKey, seededRandom } from './daily';

const DAY = '2026-12-09';

describe('dayKey', () => {
  it('formats a timestamp as its UTC calendar day', () => {
    expect(dayKey(Date.UTC(2026, 11, 9, 23, 59, 59))).toBe('2026-12-09');
    expect(dayKey(Date.UTC(2026, 11, 10, 0, 0, 0))).toBe('2026-12-10');
  });
});

describe('seededRandom', () => {
  it('is deterministic for one seed and varies between seeds', () => {
    const first = seededRandom('alpha');
    const second = seededRandom('alpha');
    const other = seededRandom('beta');

    const a = [first(), first(), first()];
    const b = [second(), second(), second()];
    expect(a).toEqual(b);
    expect(a).not.toEqual([other(), other(), other()]);
    for (const value of a) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('dailyPuzzle', () => {
  it('returns the same puzzle for the same day and tier', () => {
    const first = dailyPuzzle(DAY, 'medium');
    const second = dailyPuzzle(DAY, 'medium');
    expect(second.target).toBe(first.target);
    expect(second.cards.map((card) => card.display)).toEqual(
      first.cards.map((card) => card.display),
    );
    expect(second.optimalExpr).toBe(first.optimalExpr);
  });

  it('changes the deal from day to day', () => {
    const today = dailyPuzzle('2026-12-09', 'hard');
    const tomorrow = dailyPuzzle('2026-12-10', 'hard');
    expect(tomorrow.cards.map((card) => card.display)).not.toEqual(
      today.cards.map((card) => card.display),
    );
  });

  it('keeps the target inside the tier window', () => {
    const puzzle = dailyPuzzle(DAY, 'easy');
    expect(puzzle.cards).toHaveLength(4);
    expect(puzzle.target).toBeGreaterThanOrEqual(10);
    expect(puzzle.target).toBeLessThanOrEqual(100);
  });
});
