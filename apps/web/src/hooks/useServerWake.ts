import { useCallback, useEffect, useRef, useState } from 'react';
import { healthzUrl } from '../lib/server-health';
import { useGameStore } from '../store/game-store';

const OVERLAY_DELAY_MS = 700;
const PROBE_INTERVAL_MS = 3000;
const PROBE_TIMEOUT_MS = 4000;

export type WakePhase = 'waking' | 'answering';

export interface ServerWake {
  /** True only during the first boot, and only while the socket is still down. */
  show: boolean;
  phase: WakePhase;
  elapsedSec: number;
  skip: () => void;
}

/**
 * A free Render instance sleeps after fifteen quiet minutes and takes about a
 * minute to answer. The socket retry loop is the source of truth; this probe
 * just gives the wait a visible heartbeat and a warmer first request.
 */
export function useServerWake(enabled: boolean): ServerWake {
  const wsStatus = useGameStore((state) => state.wsStatus);
  const userId = useGameStore((state) => state.userId);
  const online = wsStatus === 'connected' && userId !== null;

  const [dismissed, setDismissed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [answered, setAnswered] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const startedAt = useRef(Date.now());
  const booted = useRef(false);

  useEffect(() => {
    if (online) booted.current = true;
  }, [online]);

  useEffect(() => {
    if (!enabled) return;
    startedAt.current = Date.now();
    const tick = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt.current) / 1000));
    }, 1000);
    return () => window.clearInterval(tick);
  }, [enabled]);

  // A fast connection should never flash an overlay, so wait before showing it.
  useEffect(() => {
    if (!enabled || online) return;
    const timer = window.setTimeout(() => setVisible(true), OVERLAY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, online]);

  useEffect(() => {
    if (!enabled || online) return;
    let cancelled = false;
    let timer: number | undefined;

    const probe = async (): Promise<void> => {
      try {
        // Opaque on purpose: the API does not answer CORS preflights for this
        // origin, and a resolved request is all the wake-up needs.
        await fetch(healthzUrl(), {
          mode: 'no-cors',
          cache: 'no-store',
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        if (!cancelled) setAnswered(true);
      } catch {
        // Still asleep. The socket keeps retrying in parallel either way.
      }
      if (!cancelled) timer = window.setTimeout(probe, PROBE_INTERVAL_MS);
    };

    void probe();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [enabled, online]);

  const skip = useCallback(() => setDismissed(true), []);

  return {
    show: enabled && !booted.current && visible && !online && !dismissed,
    phase: answered ? 'answering' : 'waking',
    elapsedSec,
    skip,
  };
}
