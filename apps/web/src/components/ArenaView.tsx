import { BOT_PROFILES, DIFFICULTY_LABELS } from '@numera/shared';
import { Bot, LogOut, Swords } from 'lucide-react';
import { exitRoom } from '../lib/route';
import { useGameStore } from '../store/game-store';
import { CardBoard } from './CardBoard';
import { LiveRacePanel } from './LiveRacePanel';
import { PracticeHints } from './PracticeHints';
import { TargetBanner } from './TargetBanner';

export function ArenaView() {
  const room = useGameStore((state) => state.room);
  const userId = useGameStore((state) => state.userId);
  const wsStatus = useGameStore((state) => state.wsStatus);

  if (!room) return null;

  const me = room.players.find((player) => player.userId === userId);
  const bot = room.players.find((player) => player.isBot);
  const opponent = room.players.find((player) => !player.isBot && player.userId !== userId);
  const solo = room.mode === 'practice' || room.mode === 'daily';
  const opponentName = solo
    ? room.mode === 'daily'
      ? 'daily puzzle'
      : 'practice board'
    : bot
      ? BOT_PROFILES[room.botTier ?? 'rookie'].name
      : (opponent?.playerName ?? 'Opponent');
  const opponentOnline = solo || bot ? true : Boolean(opponent?.connected);
  const rival = room.players.find((player) => player.userId !== userId);
  const rivalScore = rival?.score ?? 0;
  const rivalMoves = rival?.movesCompleted ?? 0;

  return (
    <main className="shell pb-16 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b border-ink pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="tag text-[13px] tracking-[0.18em]">{room.roomCode}</span>
          <span className="mono hidden text-[11px] text-ink-soft sm:inline">
            {DIFFICULTY_LABELS[room.difficulty]}, {room.totalRounds}{' '}
            {room.totalRounds === 1 ? 'round' : 'rounds'}
          </span>
          <span className="mono flex items-center gap-1.5 text-[11px] text-ink-soft">
            {bot ? <Bot size={12} /> : <Swords size={12} />}
            {opponentName}
            <span
              className={`dot ${opponentOnline ? 'text-forest' : 'text-rust'}`}
              aria-hidden="true"
            />
            {room.phase === 'playing' && room.movesRequired > 0 ? (
              <span className="text-ink-faint">
                · {rivalMoves}/{room.movesRequired}
              </span>
            ) : null}
          </span>
        </div>

        <div className="flex items-end gap-4">
          <div className="hidden items-end gap-4 sm:flex">
            <div>
              <p className="label">you</p>
              <p className="mono mt-1 text-[1.2rem] leading-none font-medium">{me?.score ?? 0}</p>
            </div>
            {!solo && (
              <div>
                <p className="label">rival</p>
                <p className="mono mt-1 text-[1.2rem] leading-none font-medium">{rivalScore}</p>
              </div>
            )}
          </div>
          <button type="button" onClick={exitRoom} className="btn btn-quiet px-3 py-1.5 text-xs">
            <LogOut size={13} /> Leave
          </button>
        </div>
      </div>

      {wsStatus !== 'connected' ? (
        <output className="mono mt-4 block border border-rust bg-card px-4 py-2.5 text-[11px] text-rust">
          Connection interrupted. Reconnecting automatically (30s grace window active)...
        </output>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <TargetBanner />
          <PracticeHints />
          <CardBoard />
        </div>
        <LiveRacePanel />
      </div>
    </main>
  );
}
