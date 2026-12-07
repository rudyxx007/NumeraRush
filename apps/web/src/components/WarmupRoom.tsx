import {
  type Operator,
  type Rational,
  applyOp,
  equalsInt,
  formatRational,
  fromInt,
} from '@numera/shared';
import { useEffect, useRef, useState } from 'react';
import type { WakePhase } from '../hooks/useServerWake';

const OPERATORS: readonly Operator[] = ['+', '-', '*', '/'];

const OP_LABEL: Record<Operator, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
};

interface WarmupPuzzle {
  target: number;
  cards: [number, number, number];
}

type Feedback = { kind: 'solved' | 'retry'; text: string };

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function shuffled(cards: number[]): [number, number, number] {
  const copy = [...cards];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = randomInt(0, index);
    const held = copy[index] as number;
    copy[index] = copy[swap] as number;
    copy[swap] = held;
  }
  return [copy[0] as number, copy[1] as number, copy[2] as number];
}

/**
 * Builds a hand whose target follows from one pair and one of the two
 * order-independent operators, so the drill never argues about operand order.
 * The third card is a decoy; the player is not told which pair works.
 */
function createPuzzle(): WarmupPuzzle {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const target = randomInt(5, 13);
    const plus = Math.random() < 0.6;
    const first = randomInt(2, 9);
    const second = plus ? target - first : target / first;
    if (!Number.isInteger(second) || second < 1 || second > 9 || second === first) continue;

    const decoys = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
      (value) => value !== first && value !== second,
    );
    const decoy = decoys[randomInt(0, decoys.length - 1)] as number;
    return { target, cards: shuffled([first, second, decoy]) };
  }
  return { target: 7, cards: shuffled([3, 4, 9]) };
}

function solve(a: number, b: number, operator: Operator): Rational {
  return applyOp(fromInt(a), fromInt(b), operator);
}

export function WarmupRoom({
  phase,
  elapsedSec,
  onSkip,
}: {
  phase: WakePhase;
  elapsedSec: number;
  onSkip: () => void;
}) {
  const [puzzle, setPuzzle] = useState<WarmupPuzzle>(createPuzzle);
  const [selectedCard, setSelectedCard] = useState<number | null>(null);
  const [selectedOp, setSelectedOp] = useState<Operator | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [solvedCount, setSolvedCount] = useState(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const nextTimer = useRef<number | null>(null);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  useEffect(() => {
    return () => {
      if (nextTimer.current !== null) window.clearTimeout(nextTimer.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onSkip();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSkip]);

  const dealNext = (): void => {
    if (nextTimer.current !== null) window.clearTimeout(nextTimer.current);
    nextTimer.current = null;
    setPuzzle(createPuzzle());
    setSelectedCard(null);
    setSelectedOp(null);
    setFeedback(null);
  };

  const chooseCard = (index: number): void => {
    if (feedback?.kind === 'solved') return;

    if (selectedCard === null || selectedCard === index || selectedOp === null) {
      setSelectedCard(index);
      setFeedback(null);
      return;
    }

    const a = puzzle.cards[selectedCard] as number;
    const b = puzzle.cards[index] as number;
    let value: Rational;
    try {
      value = solve(a, b, selectedOp);
    } catch {
      setFeedback({ kind: 'retry', text: 'Division by zero is not a merge.' });
      setSelectedCard(null);
      setSelectedOp(null);
      return;
    }

    if (equalsInt(value, puzzle.target)) {
      setFeedback({
        kind: 'solved',
        text: `${a} ${OP_LABEL[selectedOp]} ${b} = ${puzzle.target}`,
      });
      setSolvedCount((count) => count + 1);
      setSelectedCard(null);
      setSelectedOp(null);
      nextTimer.current = window.setTimeout(dealNext, 1500);
      return;
    }

    setFeedback({
      kind: 'retry',
      text: `${a} ${OP_LABEL[selectedOp]} ${b} makes ${formatRational(value)}, not ${puzzle.target}.`,
    });
    setSelectedCard(null);
    setSelectedOp(null);
  };

  const status =
    phase === 'answering'
      ? 'Server answered — opening the live socket'
      : elapsedSec >= 20
        ? 'Still spinning up. A free instance can take about a minute.'
        : 'Pinging the game server';

  return (
    <div
      // biome-ignore lint/a11y/useSemanticElements: a native <dialog> would trap focus for the whole session; this overlay is a first-paint gate.
      role="dialog"
      aria-modal="true"
      aria-labelledby="wake-title"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-paper/95 px-4 py-8 backdrop-blur-[2px] sm:items-center sm:py-12"
    >
      <div ref={panelRef} tabIndex={-1} className="w-full max-w-xl outline-none">
        <div className="flex items-baseline justify-between gap-3">
          <p className="mono text-[10px] tracking-[0.14em] text-ink-soft">
            free instance &middot; cold start
          </p>
          <p className="mono text-[10px] text-ink-soft">{elapsedSec}s</p>
        </div>

        <h2 id="wake-title" className="display mt-3 text-[clamp(1.9rem,5vw,2.6rem)]">
          Waking the arena.
        </h2>
        <p className="mt-3 max-w-[52ch] text-[13.5px] leading-[1.6] text-ink-soft">
          The game server naps after fifteen quiet minutes and takes about a minute to answer. Here
          is one practice merge while the real board is dealt — same rules, no clock, nothing
          recorded.
        </p>

        <div className="mt-4 flex items-center gap-2 border-y border-rule py-2">
          <span className="dot animate-pulse text-saffron" aria-hidden="true" />
          <p className="mono text-[10px] text-ink-soft" aria-live="polite">
            {status}
          </p>
        </div>

        <div
          className="sheet sheet-lift mt-4 deal-in"
          key={`${puzzle.target}-${puzzle.cards.join('-')}`}
        >
          <div className="flex items-baseline justify-between gap-3 border-b border-ink px-4 py-3">
            <span className="label">practice hand</span>
            <span className="mono text-[10px] text-ink-soft">
              {solvedCount === 0 ? 'no clock' : `${solvedCount} solved`}
            </span>
          </div>

          <div className="px-4 py-4">
            <div className="flex items-baseline gap-2">
              <span className="label">hit</span>
              <span className="display text-[2.4rem] leading-none">{puzzle.target}</span>
              <span className="mono ml-auto text-[10px] text-ink-soft">use two cards</span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {puzzle.cards.map((card, index) => (
                <button
                  key={`${index}-${card}`}
                  type="button"
                  aria-pressed={selectedCard === index}
                  aria-label={`Practice card ${index + 1}: ${card}`}
                  onClick={() => chooseCard(index)}
                  className="tile"
                >
                  <span className="tile-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="tile-num block">{card}</span>
                </button>
              ))}
            </div>

            <div className="mt-2 grid grid-cols-4 gap-2">
              {OPERATORS.map((operator) => (
                <button
                  key={operator}
                  type="button"
                  aria-pressed={selectedOp === operator}
                  aria-label={`Practice operator ${operator}`}
                  disabled={selectedCard === null || feedback?.kind === 'solved'}
                  onClick={() => setSelectedOp(selectedOp === operator ? null : operator)}
                  className="op-tile"
                >
                  {OP_LABEL[operator]}
                </button>
              ))}
            </div>

            <p
              className={`mono mt-3 min-h-5 text-[11px] ${
                feedback?.kind === 'solved'
                  ? 'text-forest'
                  : feedback?.kind === 'retry'
                    ? 'text-rust'
                    : 'text-ink-soft'
              }`}
              aria-live="polite"
            >
              {feedback?.text ??
                (selectedCard === null
                  ? 'pick a card, an operator, then a second card'
                  : selectedOp === null
                    ? 'now pick an operator'
                    : 'now pick the second card')}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
          <p className="mono text-[10px] text-ink-soft">practice stays in this browser</p>
          <button
            type="button"
            onClick={onSkip}
            className="mono text-[10px] text-ink-soft underline decoration-rule underline-offset-4 transition hover:text-ink"
          >
            Skip to lobby
          </button>
        </div>
      </div>
    </div>
  );
}
