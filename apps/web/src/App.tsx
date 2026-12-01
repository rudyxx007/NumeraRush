import { Analytics } from '@vercel/analytics/react';
import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { ArenaView } from './components/ArenaView';
import { HeaderBar } from './components/HeaderBar';
import { InkField } from './components/InkField';
import { LeaderboardDrawer } from './components/LeaderboardDrawer';
import { LobbyView } from './components/LobbyView';
import { MatchOverModal } from './components/MatchOverModal';
import { RoundSummaryModal } from './components/RoundSummaryModal';
import { WaitingRoom } from './components/WaitingRoom';
import { readDevScene, seedDevScene } from './lib/dev-seed';
import { markLobbyView, pushRoomView, replaceLobbyView, roomCodeFromUrl } from './lib/route';
import { useFxStore } from './store/fx-store';
import { useGameStore } from './store/game-store';

const WS_URL = (import.meta.env.VITE_WS_URL as string | undefined) ?? 'ws://localhost:4000/ws';

function healthzUrl(wsUrl: string): string {
  return wsUrl.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/ws\/?$/, '/healthz');
}

/** Best-effort wake-up so Render leaves its cold start before the socket retries. */
function wakeServer(): void {
  try {
    void fetch(healthzUrl(WS_URL)).catch(() => {
      // The WebSocket retry loop is the fallback; a failed ping changes nothing.
    });
  } catch {
    // Malformed URL: ignore silently.
  }
}

function ErrorToast() {
  const error = useGameStore((state) => state.error);
  const dismiss = useGameStore((state) => state.dismissError);

  useEffect(() => {
    if (!error) return;
    const timeout = window.setTimeout(dismiss, 6000);
    return () => window.clearTimeout(timeout);
  }, [error, dismiss]);

  if (!error) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
      <div
        role="alert"
        className="pointer-events-auto flex max-w-lg items-start gap-3 border border-ink bg-ink px-4 py-3 text-paper shadow-[5px_5px_0_rgba(21,23,15,0.25)]"
      >
        <span className="mono mt-0.5 shrink-0 text-[9px] tracking-[0.1em] text-saffron">
          {error.code.toLowerCase().replaceAll('_', ' ')}
        </span>
        <p className="min-w-0 text-[12px] leading-snug">{error.message}</p>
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
  const roomCode = room?.roomCode ?? null;
  const previousRoomCode = useRef<string | null>(null);

  useEffect(() => {
    if (devScene) {
      seedDevScene(devScene);
      return;
    }
    wakeServer();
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
      <div className="app-layer" id="main-content" tabIndex={-1}>
        <HeaderBar />
        {!room ? <LobbyView /> : showWaitingRoom ? <WaitingRoom /> : <ArenaView />}
        {showLeaderboard ? <LeaderboardDrawer /> : null}
        <RoundSummaryModal />
        <MatchOverModal />
        <ErrorToast />
      </div>
    </>
  );
}
