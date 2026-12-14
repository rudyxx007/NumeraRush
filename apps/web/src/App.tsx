import { Analytics } from '@vercel/analytics/react';
import { X } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { HeaderBar } from './components/HeaderBar';
import { InkField } from './components/InkField';
import { KeyboardHelp } from './components/KeyboardHelp';
import { LobbyView } from './components/LobbyView';
import { MatchOverModal } from './components/MatchOverModal';
import { ReplayModal } from './components/ReplayModal';
import { RoundSummaryModal } from './components/RoundSummaryModal';
import { TutorialOverlay } from './components/TutorialOverlay';
import { WaitingRoom } from './components/WaitingRoom';
import { WarmupRoom } from './components/WarmupRoom';
import { useServerWake } from './hooks/useServerWake';
import { readDevScene, seedDevScene } from './lib/dev-seed';
import { markLobbyView, pushRoomView, replaceLobbyView, roomCodeFromUrl } from './lib/route';
import { useFxStore } from './store/fx-store';
import { useGameStore } from './store/game-store';

// The arena and the standings drawer are only needed after the first click.
// Loading them on demand keeps the lobby's first paint small.
const ArenaView = lazy(() =>
  import('./components/ArenaView').then((module) => ({ default: module.ArenaView })),
);
const LeaderboardDrawer = lazy(() =>
  import('./components/LeaderboardDrawer').then((module) => ({
    default: module.LeaderboardDrawer,
  })),
);

function ErrorToast() {
  const error = useGameStore((state) => state.error);
  const dismiss = useGameStore((state) => state.dismissError);
  const retryAfterMs = error?.retryAfterMs ?? 0;
  const [remainingMs, setRemainingMs] = useState(0);

  // A rate-limited action stays on screen with a live countdown, so the wait
  // is visible instead of a message that vanishes before it can be read.
  useEffect(() => {
    if (retryAfterMs <= 0) {
      setRemainingMs(0);
      return;
    }
    const deadline = Date.now() + retryAfterMs;
    setRemainingMs(retryAfterMs);
    const timer = window.setInterval(() => {
      const left = Math.max(0, deadline - Date.now());
      setRemainingMs(left);
      if (left === 0) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [retryAfterMs]);

  useEffect(() => {
    if (!error) return;
    // Rate-limit notices are dismissed by their countdown, not by a timer.
    if (error.retryAfterMs) return;
    const timeout = window.setTimeout(dismiss, 6000);
    return () => window.clearTimeout(timeout);
  }, [error, dismiss]);

  if (!error) return null;

  const waitSeconds = Math.ceil(remainingMs / 1000);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
      <div
        role="alert"
        className="pointer-events-auto flex max-w-lg items-start gap-3 border border-ink bg-ink px-4 py-3 text-paper shadow-[5px_5px_0_rgba(21,23,15,0.25)]"
      >
        <span className="mono mt-0.5 shrink-0 text-[9px] tracking-[0.1em] text-saffron">
          {error.code.toLowerCase().replaceAll('_', ' ')}
        </span>
        <div className="min-w-0">
          <p className="text-[12px] leading-snug">{error.message}</p>
          {waitSeconds > 0 ? (
            <p className="mono mt-1 text-[10px] text-saffron" aria-live="polite">
              try again in {waitSeconds}s
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss error"
          className="ml-1 shrink-0 text-paper/60 transition hover:text-paper"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const connect = useGameStore((state) => state.connect);
  const room = useGameStore((state) => state.room);
  const fxVariant = useFxStore((state) => state.variant);

  const devScene = readDevScene();
  const wake = useServerWake(devScene === null);
  const roomCode = room?.roomCode ?? null;
  const previousRoomCode = useRef<string | null>(null);

  useEffect(() => {
    if (devScene) {
      seedDevScene(devScene);
      return;
    }
    connect();
  }, [connect, devScene]);

  // Keep the URL in step with the active room so Back/Forward navigate views.
  useEffect(() => {
    const previous = previousRoomCode.current;
    previousRoomCode.current = roomCode;

    if (roomCode) {
      pushRoomView(roomCode);
      return;
    }
    if (previous && roomCodeFromUrl()) {
      replaceLobbyView();
    }
  }, [roomCode]);

  useEffect(() => {
    const onPopState = (): void => {
      const code = roomCodeFromUrl();
      const current = useGameStore.getState().room;

      if (!code) {
        markLobbyView();
        if (current) useGameStore.getState().leaveRoom();
        return;
      }

      if (current && current.roomCode !== code) {
        useGameStore.getState().leaveRoom();
        return;
      }

      if (!current) replaceLobbyView();
    };

    window.addEventListener('popstate', onPopState);
    markLobbyView();
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const showWaitingRoom = room !== null && room.mode === 'pvp' && room.phase === 'waiting';
  const fieldIntensity = room === null ? 0.32 : room.phase === 'playing' ? 1 : 0.6;
  const showLeaderboard = devScene === null;

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <InkField intensity={fieldIntensity} variant={fxVariant} />
      <Analytics mode={import.meta.env.PROD ? 'production' : 'development'} />
      <div className="app-layer" id="main-content" tabIndex={-1} inert={wake.show}>
        <HeaderBar />
        <Suspense fallback={null}>
          {!room ? <LobbyView /> : showWaitingRoom ? <WaitingRoom /> : <ArenaView />}
        </Suspense>
        {showLeaderboard ? (
          <Suspense fallback={null}>
            <LeaderboardDrawer />
          </Suspense>
        ) : null}
        <RoundSummaryModal />
        <MatchOverModal />
        <ReplayModal />
        <TutorialOverlay />
        <KeyboardHelp />
        <ErrorToast />
      </div>
      {wake.show ? (
        <WarmupRoom phase={wake.phase} elapsedSec={wake.elapsedSec} onSkip={wake.skip} />
      ) : null}
    </>
  );
}
