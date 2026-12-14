import { Lightbulb, RotateCcw } from 'lucide-react';
import { useGameStore } from '../store/game-store';

function cardIndex(list: { id: string }[], id: string | null): number | null {
  if (id === null) return null;
  const index = list.findIndex((card) => card.id === id);
  return index < 0 ? null : index + 1;
}

/** Practice-only helper: names the next verified merge on this board. */
export function PracticeHints() {
  const room = useGameStore((state) => state.room);
  const hint = useGameStore((state) => state.hint);
  const requestHint = useGameStore((state) => state.requestHint);

  if (!room || room.mode !== 'practice') return null;

  const first = cardIndex(room.cards, hint?.cardAId ?? null);
  const second = cardIndex(room.cards, hint?.cardBId ?? null);
  const focus =
    first !== null && second !== null
      ? `Cards ${first} and ${second}: ${hint?.text ?? ''}`
      : (hint?.text ?? null);

  return (
    <section className="sheet">
      <div className="flex items-center justify-between gap-2 border-b border-ink px-5 py-3">
        <h2 className="display flex items-center gap-2 text-[1.1rem]">
          <Lightbulb size={15} className="text-saffron" />
          Practice hints
        </h2>
        <span className="mono text-[10px] text-ink-soft">not scored</span>
      </div>

      <div className="px-5 py-4">
        <p className="text-[12.5px] text-ink-soft">
          Show one verified merge at a time. Hints follow a real solution, so a full pass always
          lands exactly on the target.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={requestHint} className="btn px-3 py-1.5">
            <Lightbulb size={13} />
            {hint ? 'Next step' : 'Show a hint'}
          </button>
          <span className="mono text-[10px] text-ink-soft">
            {hint ? `step ${hint.stepNumber} of ${room.movesRequired}` : 'nothing revealed yet'}
          </span>
        </div>

        <p
          aria-live="polite"
          className="mono mt-3 min-h-5 border-t border-rule pt-3 text-[12px] text-ink"
        >
          {focus ?? ' '}
        </p>

        {hint?.done ? (
          <p className="mono mt-1 flex items-center gap-1.5 text-[10px] text-rust">
            <RotateCcw size={11} /> reset the board to follow the hints again
          </p>
        ) : null}
      </div>
    </section>
  );
}
