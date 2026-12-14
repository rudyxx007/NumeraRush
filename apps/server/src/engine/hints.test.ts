import { type CardDTO, fromInt, toCardDTO } from '@numera/shared';
import { describe, expect, it } from 'vitest';
import { nextHintStep } from './hints';
import type { SolutionMove } from './puzzle-generator';

function cards(values: number[]): CardDTO[] {
  return values.map((value, index) => toCardDTO(`c_${index}`, fromInt(value), String(value)));
}

const PLAN: SolutionMove[] = [
  {
    cardAId: 'c_0',
    cardBId: 'c_1',
    operator: '*',
    resultCardId: 'm_1',
    displayStep: '6 * 4 = 24',
  },
  {
    cardAId: 'm_1',
    cardBId: 'c_2',
    operator: '*',
    resultCardId: 'm_2',
    displayStep: '24 * 3 = 72',
  },
  {
    cardAId: 'm_2',
    cardBId: 'c_3',
    operator: '/',
    resultCardId: 'm_3',
    displayStep: '72 / 2 = 36',
  },
];

describe('nextHintStep', () => {
  it('returns the first move that fits the dealt board', () => {
    const hint = nextHintStep(PLAN, cards([6, 4, 3, 2]));
    expect(hint?.stepNumber).toBe(1);
    expect(hint?.cardAId).toBe('c_0');
    expect(hint?.cardBId).toBe('c_1');
    expect(hint?.text).toBe('6 × 4 = 24');
  });

  it('skips a step once its cards are merged away', () => {
    const board = [...cards([6, 4, 3, 2]).slice(2), toCardDTO('m_1', fromInt(24), '(6 * 4)')];
    const hint = nextHintStep(PLAN, board);
    expect(hint?.stepNumber).toBe(2);
    expect(hint?.text).toBe('24 × 3 = 72');
  });

  it('returns null when the board no longer matches the plan', () => {
    const board = [toCardDTO('m_9', fromInt(5), '(x)')];
    expect(nextHintStep(PLAN, board)).toBeNull();
  });
});
