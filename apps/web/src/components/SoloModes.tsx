import { DIFFICULTY_LABELS, type Difficulty } from '@numera/shared';
import { CalendarDays, Lightbulb, Trophy } from 'lucide-react';
import { useEffect } from 'react';
import { useGameStore } from '../store/game-store';

function formatMs(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Practice and the shared daily puzzle: one board, no rival, no rating. */
export function SoloModes({ difficulty }: { difficulty: Difficulty }) {
  const createRoom = useGameStore((state) => state.createRoom);
  const fetchDaily = useGameStore((state) => state.fetchDaily);
  const daily = useGameStore((state) => state.daily);
  const userId = useGameStore((state) => state.userId);
  const wsStatus = useGameStore((state) => state.wsStatus);

  const online = wsStatus === 'connected' && userId !== null;
  const tier = DIFFICULTY_LABELS[difficulty];

  useEffect(() => {
    if (online) fetchDaily(difficulty);
  }, [online, difficulty, fetchDaily]);

  const rows = daily?.difficulty === difficulty ? (daily?.leaderboard ?? []) : [];
  const yourBest = daily?.difficulty === difficulty ? daily.yourBestMs : null;

  return (
    <section className="shell mt-12">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-ink pb-3">
        <h2 className="display text-[clamp(1.4rem,2.4vw,1.8rem)]">Play solo</h2>
        <span className="mono text-[11px] text-ink-soft">no rival needed, no rating moved</span>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div className="sheet flex flex-col p-5">
          <div className="flex items-center gap-2">
            <Lightbulb size={15} className="text-saffron" />
            <h3 className="display text-[1.2rem]">Practice with hints</h3>
          </div>
          <p className="mt-1.5 max-w-[42ch] text-[13px] text-ink-soft">
            Learn the merge mechanic at your own pace. Ask for one verified step at a time; the
            board stays live and the clock still runs.
          </p>

          <dl className="mt-5">
            <div className="ledger-row">
              <dt className="text-ink-soft">table</dt>
              <dd className="mono">{tier} · 1 round</dd>
            </div>
            <div className="ledger-row">
              <dt className="text-ink-soft">hints</dt>
              <dd className="mono">one step at a time</dd>
            </div>
            <div className="ledger-row">
              <dt className="text-ink-soft">rating</dt>
              <dd className="mono">untouched</dd>
            </div>
          </dl>

          <div className="mt-auto pt-6">
            <button
              type="button"
              onClick={() => createRoom({ difficulty, totalRounds: 1, mode: 'practice' })}
              disabled={!online}
              className="btn btn-block"
            >
              <Lightbulb size={14} />
              Start practice
            </button>
          </div>
        </div>

        <div className="sheet flex flex-col p-5">
          <div className="flex items-center gap-2">
            <CalendarDays size={15} className="text-ultra" />
            <h3 className="display text-[1.2rem]">Daily puzzle</h3>
          </div>
          <p className="mt-1.5 max-w-[42ch] text-[13px] text-ink-soft">
            One puzzle for every player, every day, in UTC. Solve it as fast as you can. Your best
            time is kept; a slower second try never replaces it.
          </p>

          <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-y border-rule py-2">
            <span className="mono text-[11px] text-ink-soft">
              {daily?.difficulty === difficulty ? daily.day : 'today'} · {tier}
            </span>
            <span className="mono text-[11px] text-ink">
              {yourBest !== null ? `your best ${formatMs(yourBest)}` : 'not solved yet'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => createRoom({ difficulty, totalRounds: 1, mode: 'daily' })}
            disabled={!online}
            className="btn btn-solid btn-block mt-4"
          >
            <CalendarDays size={14} />
            Play today&apos;s puzzle
          </button>

          <div className="mt-4">
            <p className="label flex items-center gap-1.5">
              <Trophy size={11} /> today&apos;s fastest
            </p>
            <ol className="mt-1.5">
              {rows.slice(0, 5).map((row, index) => (
                <li
                  key={`${row.userId}-${row.solvedAt}`}
                  className={`mono flex items-baseline gap-2 border-b border-rule py-1.5 text-[11px] ${
                    row.userId === userId ? 'text-ultra' : 'text-ink'
                  }`}
                >
                  <span className="w-4 text-ink-faint">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-sans text-[12px]">
                    {row.playerName}
                  </span>
                  <span className="font-medium">{formatMs(row.solveMs)}</span>
                </li>
              ))}
              {rows.length === 0 && (
                <li className="mono border-b border-rule py-3 text-[10px] text-ink-soft">
                  {online ? 'nobody has solved it yet today' : 'connect to see the board'}
                </li>
              )}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
