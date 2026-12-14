import { useStatus } from '@powersync/react';
import {
  ArrowLeft,
  Check,
  HelpCircle,
  Keyboard,
  Pencil,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { exitRoom } from '../lib/route';
import { FX_VARIANTS, useFxStore } from '../store/fx-store';
import { useGameStore } from '../store/game-store';
import { useSoundStore } from '../store/sound-store';

function Readout({
  tone,
  title,
  children,
}: {
  tone: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className="mono flex items-center gap-1.5 text-[11px] whitespace-nowrap text-ink-soft"
    >
      <span className={`dot ${tone}`} aria-hidden="true" />
      {children}
    </span>
  );
}

export function HeaderBar() {
  const playerName = useGameStore((state) => state.playerName);
  const setPlayerName = useGameStore((state) => state.setPlayerName);
  const wsStatus = useGameStore((state) => state.wsStatus);
  const toggleLeaderboard = useGameStore((state) => state.toggleLeaderboard);
  const openTutorial = useGameStore((state) => state.openTutorial);
  const toggleHelp = useGameStore((state) => state.toggleHelp);
  const inRoom = useGameStore((state) => state.room !== null);
  const muted = useSoundStore((state) => state.muted);
  const toggleMuted = useSoundStore((state) => state.toggleMuted);
  const fxVariant = useFxStore((state) => state.variant);
  const cycleFx = useFxStore((state) => state.cycleVariant);
  const gpuSupported = useFxStore((state) => state.gpuSupported);
  const syncStatus = useStatus();

  const fxChoice = FX_VARIANTS.find((choice) => choice.id === fxVariant);
  const fxLabel = fxChoice?.label ?? 'Equation rain';

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(playerName);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = (): void => {
    setPlayerName(draft);
    setEditing(false);
  };

  const wsTone =
    wsStatus === 'connected'
      ? 'text-forest'
      : wsStatus === 'connecting'
        ? 'text-saffron'
        : 'text-ink-faint';
  const wsLabel = wsStatus === 'connected' ? 'live' : wsStatus === 'connecting' ? 'dialing' : 'off';

  const synced = syncStatus.connected && syncStatus.hasSynced;
  const syncTone = synced
    ? 'text-forest'
    : syncStatus.connecting || syncStatus.connected
      ? 'text-saffron'
      : 'text-ink-faint';
  const syncLabel = synced
    ? 'synced'
    : syncStatus.connecting || syncStatus.connected
      ? 'syncing'
      : 'off';
  const syncTitle =
    syncStatus.downloadError?.message ??
    (synced ? 'PowerSync local SQLite replica synced' : 'PowerSync local SQLite status');

  return (
    <header className="sticky top-0 z-40 border-b border-ink bg-paper">
      <div className="shell flex h-16 items-center gap-4">
        <div className="flex items-center gap-2.5">
          <span
            className="display grid h-8 w-8 place-items-center border border-ink bg-ink text-[17px] text-paper"
            aria-hidden="true"
          >
            ÷
          </span>
          <div className="leading-none">
            <span className="display text-[1.15rem] tracking-[-0.04em]">numerarush</span>
            <span className="mono mt-1 hidden text-[9px] tracking-[0.16em] text-ink-soft sm:block">
              exact arithmetic arena
            </span>
          </div>
        </div>

        <nav
          aria-label="Main navigation"
          className="ml-auto flex items-center gap-1.5 sm:gap-3 lg:gap-5"
        >
          <div className="hidden items-center gap-3 lg:flex">
            <Readout tone={wsTone}>ws {wsLabel}</Readout>
            <Readout tone={syncTone} title={syncTitle}>
              sqlite {syncLabel}
            </Readout>
            <span className="h-5 w-px bg-rule" aria-hidden="true" />
          </div>

          {editing ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                commit();
              }}
              className="flex items-center gap-1 border border-ink bg-card px-1.5 py-1"
            >
              <input
                ref={inputRef}
                value={draft}
                maxLength={24}
                aria-label="Display name"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setEditing(false);
                }}
                className="w-24 bg-transparent font-sans text-xs font-medium text-ink outline-none"
              />
              <button
                type="submit"
                className="text-forest transition hover:text-ink"
                aria-label="Save display name"
              >
                <Check size={14} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraft(playerName);
                setEditing(true);
              }}
              className="group flex items-center gap-1.5 border-b border-transparent py-1 text-[13px] font-medium text-ink transition hover:border-ink"
            >
              <span className="max-w-[5.5rem] truncate sm:max-w-[8rem]">{playerName}</span>
              <Pencil size={11} className="text-ink-faint transition group-hover:text-ink" />
            </button>
          )}

          <button
            type="button"
            onClick={cycleFx}
            className="btn btn-quiet hidden px-2.5 py-1.5 sm:inline-flex"
            aria-label={`WebGPU scene: ${fxLabel}. Switch to the next scene`}
            title={
              gpuSupported
                ? `WebGPU scene: ${fxLabel} — ${fxChoice?.note ?? 'ambient shader'}`
                : 'WebGPU unavailable — using the CSS colour wash'
            }
          >
            <Sparkles size={14} />
            <span className="hidden md:inline">{fxLabel}</span>
          </button>

          <button
            type="button"
            onClick={toggleMuted}
            className="btn btn-quiet px-2.5 py-1.5"
            aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
            title={muted ? 'Sound and haptics are off' : 'Sound and haptics are on'}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            <span className="hidden md:inline">{muted ? 'Muted' : 'Sound'}</span>
          </button>

          <button
            type="button"
            onClick={openTutorial}
            className="btn btn-quiet px-2.5 py-1.5"
            aria-label="How to play"
            title="How to play"
          >
            <HelpCircle size={14} />
            <span className="hidden md:inline">How to play</span>
          </button>

          <button
            type="button"
            onClick={() => toggleHelp()}
            className="btn btn-quiet hidden px-2.5 py-1.5 sm:inline-flex"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
          >
            <Keyboard size={14} />
            <span className="kbd">?</span>
          </button>

          <button
            type="button"
            onClick={() => toggleLeaderboard()}
            className="btn btn-quiet px-2.5 py-1.5"
            aria-label="Open leaderboard"
          >
            <Trophy size={14} />
            <span className="hidden sm:inline">Standings</span>
          </button>

          {inRoom ? (
            <button
              type="button"
              onClick={exitRoom}
              className="btn btn-quiet px-2.5 py-1.5"
              aria-label="Back to lobby"
            >
              <ArrowLeft size={14} />
              <span className="hidden sm:inline">Lobby</span>
            </button>
          ) : null}
        </nav>
      </div>

      <div className="shell flex items-center gap-3 pb-2 lg:hidden">
        <Readout tone={wsTone}>ws {wsLabel}</Readout>
        <Readout tone={syncTone} title={syncTitle}>
          sqlite {syncLabel}
        </Readout>
      </div>
    </header>
  );
}
