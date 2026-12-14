import type { ReplayCardDTO, ReplayRoundDTO } from '@numera/shared';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useModalDialog } from '../hooks/useModalDialog';
import { useGameStore } from '../store/game-store';

/**
 * Replays the board from the stored trace: start from the dealt cards and apply
 * each merged move in order. No math is re-run here, so the viewer shows exactly
 * what the server stored.
 */
function boardAt(round: ReplayRoundDTO, userId: string, step: number): ReplayCardDTO[] {
  let cards = round.cards.map((card) => ({ ...card }));
  for (const move of round.moves.slice(0, step)) {
    if (move.userId !== userId) continue;
    cards = cards.filter((card) => card.id !== move.cardAId && card.id !== move.cardBId);
    cards.push({
      id: move.resultId,
      display: move.resultDisplay,
      expr: move.resultExpr,
    });
  }
  return cards;
}

export function ReplayModal() {
  const open = useGameStore((state) => state.replayOpen);
  const replay = useGameStore((state) => state.replay);
  const loading = useGameStore((state) => state.replayLoading);
  const close = useGameStore((state) => state.closeReplay);
  const selfId = useGameStore((state) => state.userId);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [roundIndex, setRoundIndex] = useState(0);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [step, setStep] = useState(0);

  useModalDialog(dialogRef, open, close);

  // Start on the player who took the round; the other seat stays one click away.
  useEffect(() => {
    if (!replay) return;
    setRoundIndex(0);
    setStep(0);
    setSelectedPlayerId(replay.winnerUserId ?? replay.players[0]?.userId ?? null);
  }, [replay]);

  const round = replay?.rounds[roundIndex];
  const activePlayerId = selectedPlayerId ?? replay?.players[0]?.userId ?? null;
  const playerMoves = useMemo(
    () => (round && activePlayerId ? round.moves.filter((m) => m.userId === activePlayerId) : []),
    [round, activePlayerId],
  );
  const maxStep = playerMoves.length;
  const board = round && activePlayerId ? boardAt(round, activePlayerId, step) : [];

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setStep((current) => Math.min(maxStep, current + 1));
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setStep((current) => Math.max(0, current - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, maxStep]);

  if (!open) return null;

  const players = replay?.players ?? [];

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-label="Match replay"
      className="m-auto w-[calc(100%-2.5rem)] max-w-2xl overflow-visible border-0 bg-transparent p-0 text-ink backdrop:bg-ink/35 backdrop:backdrop-blur-[2px]"
    >
      <div className="modal-sheet sheet-in overflow-hidden">
        <div className="flex items-start gap-3 border-b border-ink p-5 sm:p-6">
          <div className="min-w-0 flex-1">
            <p className="mono text-[10px] tracking-[0.12em] text-ink-soft">
              replay {replay ? `· ${replay.roomCode}` : ''}
            </p>
            <h2 className="display mt-2 text-[1.5rem] sm:text-[1.7rem]">
              {round
                ? `Round ${String(round.roundNumber).padStart(2, '0')} step by step`
                : 'Replay'}
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close replay"
            className="text-ink-soft transition hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        {loading || !replay || !round ? (
          <div className="p-6">
            <p className="text-[13px] text-ink-soft">
              {loading
                ? 'Loading the stored moves…'
                : 'This match has no stored replay. Replays are saved when a match ends.'}
            </p>
          </div>
        ) : (
          <div className="p-5 sm:p-6">
            {replay.rounds.length > 1 ? (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Replay rounds">
                {replay.rounds.map((item, index) => (
                  <button
                    key={item.roundNumber}
                    type="button"
                    role="tab"
                    aria-selected={index === roundIndex}
                    onClick={() => {
                      setRoundIndex(index);
                      setStep(0);
                      setSelectedPlayerId(item.winnerUserId ?? replay.players[0]?.userId ?? null);
                    }}
                    className={`mono border px-2 py-1 text-[10px] tracking-[0.08em] ${
                      index === roundIndex
                        ? 'border-ink bg-ink text-paper'
                        : 'border-rule bg-card text-ink-soft hover:border-ink'
                    }`}
                  >
                    r{String(item.roundNumber).padStart(2, '0')}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-ink bg-paper px-4 py-3">
              <div>
                <p className="label">target</p>
                <p className="mono mt-0.5 text-[1.3rem] leading-none font-medium">{round.target}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {players.map((player) => (
                  <button
                    key={player.userId}
                    type="button"
                    onClick={() => {
                      setSelectedPlayerId(player.userId);
                      setStep(0);
                    }}
                    aria-pressed={player.userId === activePlayerId}
                    className={`mono border px-2.5 py-1 text-[10px] ${
                      player.userId === activePlayerId
                        ? 'border-ink bg-card text-ink'
                        : 'border-rule bg-transparent text-ink-soft hover:border-ink'
                    }`}
                  >
                    {player.playerName}
                    {player.userId === selfId ? ' (you)' : ''}
                  </button>
                ))}
              </div>
            </div>

            <ul
              className="mt-4 flex flex-wrap gap-2"
              aria-live="polite"
              aria-label="Board at this step"
            >
              {board.map((card) => (
                <li
                  key={card.id}
                  className="mono min-w-[3.5rem] border border-ink bg-card px-3 py-2 text-center text-[13px]"
                  title={card.expr}
                >
                  {card.display}
                </li>
              ))}
            </ul>

            <div className="mt-4 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setStep((current) => Math.max(0, current - 1))}
                disabled={step === 0}
                aria-label="Previous step"
                className="btn btn-quiet px-2 py-1 disabled:opacity-40"
              >
                <ChevronLeft size={15} />
              </button>
              <input
                type="range"
                min={0}
                max={maxStep}
                value={step}
                onChange={(event) => setStep(Number(event.target.value))}
                aria-label="Replay step"
                aria-valuetext={`Step ${step} of ${maxStep}`}
                className="h-1 flex-1 accent-ink"
              />
              <button
                type="button"
                onClick={() => setStep((current) => Math.min(maxStep, current + 1))}
                disabled={step >= maxStep}
                aria-label="Next step"
                className="btn btn-quiet px-2 py-1 disabled:opacity-40"
              >
                <ChevronRight size={15} />
              </button>
              <span className="mono w-20 shrink-0 text-right text-[10px] text-ink-soft">
                {step} / {maxStep} merges
              </span>
            </div>

            <ol className="mt-4 border-t border-rule">
              {playerMoves.map((move, index) => {
                const active = index === step - 1;
                return (
                  <li
                    key={`${move.resultId}-${index}`}
                    className={`flex items-baseline gap-3 border-b border-rule px-1 py-1.5 ${
                      active ? 'bg-paper' : ''
                    }`}
                  >
                    <span className="mono w-4 shrink-0 text-[10px] text-ink-faint">
                      {index + 1}
                    </span>
                    <span className="mono min-w-0 flex-1 truncate text-[12px]">
                      {move.resultExpr}
                    </span>
                    <span className="mono shrink-0 text-[10px] text-ink-soft">
                      {(move.atMs / 1000).toFixed(1)}s
                    </span>
                  </li>
                );
              })}
              {playerMoves.length === 0 ? (
                <li className="py-2 text-[12px] text-ink-soft">
                  This player made no moves in the round.
                </li>
              ) : null}
            </ol>

            {round.winningExpr && step === maxStep ? (
              <p className="mono mt-3 text-[11px] break-words text-forest">
                solved: {round.winningExpr}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </dialog>
  );
}
