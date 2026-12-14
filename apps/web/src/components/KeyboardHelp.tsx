import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useGameStore } from '../store/game-store';

const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: '1 – 7', action: 'pick a card by its number' },
  { keys: '+  −  ×  ÷', action: 'choose the operator' },
  { keys: 'x  /', action: '× and ÷ on a plain keyboard' },
  { keys: 'Z', action: 'undo the last merge' },
  { keys: 'R', action: 'reset the board' },
  { keys: 'Esc', action: 'clear the selection or close this panel' },
  { keys: '?', action: 'open or close this list' },
];

/**
 * Press ? anywhere outside a text field to see every keyboard control.
 * Reading the list needs no pointer, and the panel traps nothing: Escape
 * closes it and focus returns to the button that opened it.
 */
export function KeyboardHelp() {
  const open = useGameStore((state) => state.helpOpen);
  const toggle = useGameStore((state) => state.toggleHelp);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.key === '?') {
        event.preventDefault();
        toggle();
        return;
      }
      if (event.key === 'Escape' && useGameStore.getState().helpOpen) {
        toggle(false);
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [toggle]);

  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[55] grid place-items-center px-4">
      <button
        type="button"
        aria-label="Close keyboard shortcuts"
        onClick={() => toggle(false)}
        className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]"
      />
      <dialog
        open
        aria-labelledby="keyboard-help-title"
        className="sheet sheet-in relative m-0 w-full max-w-md border border-ink bg-card p-5 text-ink"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="mono text-[10px] tracking-[0.12em] text-ink-soft">keyboard</p>
            <h2 id="keyboard-help-title" className="display mt-1 text-[1.4rem]">
              Play without a mouse
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => toggle(false)}
            aria-label="Close keyboard shortcuts"
            className="text-ink-soft transition hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        <dl className="mt-4 border-t border-rule">
          {SHORTCUTS.map((shortcut) => (
            <div key={shortcut.keys} className="ledger-row items-baseline">
              <dt className="mono shrink-0 text-[11px] font-medium">
                <span className="kbd">{shortcut.keys}</span>
              </dt>
              <dd className="text-right text-[12px] text-ink-soft">{shortcut.action}</dd>
            </div>
          ))}
        </dl>

        <p className="mono mt-3 text-[10px] leading-relaxed text-ink-soft">
          Tab moves between controls, Enter picks, and the board reads its state aloud.
        </p>
      </dialog>
    </div>
  );
}
