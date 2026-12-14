import type { CardDTO } from '@numera/shared';
import type { SolutionMove } from './puzzle-generator';

export interface HintStep {
  /** 1-based position in the verified plan. */
  stepNumber: number;
  text: string;
  cardAId: string;
  cardBId: string;
}

const GLYPHS: Array<[RegExp, string]> = [
  [/\*/g, '×'],
  [/\//g, '÷'],
  [/\s-\s/g, ' − '],
];

function readable(step: string): string {
  return GLYPHS.reduce((text, [pattern, glyph]) => text.replace(pattern, glyph), step);
}

/**
 * The next verified move that is still playable on this board. Card ids are
 * deterministic (c_0…, m_1…), so a player who follows the hints stays in step
 * with the plan; if the board drifted, the caller gets `null` and can say so.
 */
export function nextHintStep(
  plan: readonly SolutionMove[],
  cards: readonly CardDTO[],
): HintStep | null {
  const ids = new Set(cards.map((card) => card.id));
  for (let index = 0; index < plan.length; index += 1) {
    const move = plan[index];
    if (!move) continue;
    if (ids.has(move.cardAId) && ids.has(move.cardBId)) {
      return {
        stepNumber: index + 1,
        text: readable(move.displayStep),
        cardAId: move.cardAId,
        cardBId: move.cardBId,
      };
    }
  }
  return null;
}
