import { ArrowRight, Check } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useModalDialog } from '../hooks/useModalDialog';
import { useGameStore } from '../store/game-store';

interface Step {
  title: string;
  body: string;
  sketch: ReactNode;
}

const TILE = 'grid h-12 w-12 place-items-center border border-ink bg-card font-mono text-[18px]';

const STEPS: Step[] = [
  {
    title: 'Pick a card, an operator, then a second card.',
    body: 'The two cards merge into one. Use + − × ÷. Press the operator again to change it, or pick the first card again to cancel.',
    sketch: (
      <div className="flex items-center gap-2">
        <span className={TILE}>6</span>
        <span className="mono text-[16px] text-ink-soft">×</span>
        <span className={TILE}>4</span>
        <ArrowRight size={14} className="text-ink-faint" />
        <span className={`${TILE} border-ultra bg-ultra text-white`}>24</span>
      </div>
    ),
  },
  {
    title: 'Hit the target exactly. Use every card.',
    body: 'One merge removes two cards and leaves one. Keep merging until a single card is left. It must equal the target, with no rounding. Values are exact fractions, so 8 ÷ (3 − 8/3) is exactly 24.',
    sketch: (
      <div className="border border-ink bg-paper px-4 py-3">
        <p className="label">target</p>
        <p className="display mt-1 text-[2.2rem] leading-none text-forest">24</p>
        <p className="mono mt-2 text-[10px] text-ink-soft">last card must read exactly 24</p>
      </div>
    ),
  },
  {
    title: 'Race a rival, the clock, or just yourself.',
    body: 'Ranked finds an opponent near your Elo. Bot duels start at once. Practice gives hints and records nothing. The daily puzzle is the same for everyone today and has its own leaderboard.',
    sketch: (
      <ul className="space-y-1.5">
        {[
          'Ranked — Elo matching',
          'Bot duel — three tiers',
          'Practice — hints, no rating',
          'Daily — one shared puzzle',
        ].map((line) => (
          <li key={line} className="mono flex items-center gap-2 text-[11px] text-ink-soft">
            <span className="dot text-forest" aria-hidden="true" />
            {line}
          </li>
        ))}
      </ul>
    ),
  },
];

export function TutorialOverlay() {
  const open = useGameStore((state) => state.tutorialOpen);
  const close = useGameStore((state) => state.closeTutorial);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [step, setStep] = useState(0);

  useModalDialog(dialogRef, open, close);

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  if (!open) return null;

  const current = STEPS[step] ?? STEPS[0];
  const last = step >= STEPS.length - 1;
  if (!current) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-label="How to play NumeraRush"
      className="m-auto w-[calc(100%-2rem)] max-w-md overflow-visible border-0 bg-transparent p-0 text-ink backdrop:bg-ink/35 backdrop:backdrop-blur-[2px]"
    >
      <div className="modal-sheet sheet-in overflow-hidden">
        <div className="flex items-baseline justify-between border-b border-ink px-5 py-3">
          <p className="mono text-[10px] tracking-[0.14em] text-ink-soft">how to play</p>
          <p className="mono text-[10px] text-ink-soft">
            {step + 1} / {STEPS.length}
          </p>
        </div>

        <div className="px-5 py-5">
          <h2 className="display text-[1.45rem] leading-tight">{current.title}</h2>
          <p className="mt-2.5 text-[13px] leading-[1.6] text-ink-soft">{current.body}</p>
          <div className="mt-4 flex justify-center border border-rule bg-paper px-4 py-4">
            {current.sketch}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-ink px-5 py-3">
          <button type="button" onClick={close} className="btn btn-quiet px-3 py-1.5">
            Skip
          </button>

          <div className="flex items-center gap-2">
            <div className="mr-1 flex gap-1" aria-hidden="true">
              {STEPS.map((item, index) => (
                <span
                  key={item.title}
                  className={`h-1.5 w-4 ${index === step ? 'bg-ink' : 'bg-rule'}`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => (last ? close() : setStep(step + 1))}
              className="btn btn-solid px-3 py-1.5"
            >
              {last ? (
                <>
                  <Check size={13} /> Start playing
                </>
              ) : (
                <>
                  Next <ArrowRight size={13} />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
