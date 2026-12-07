const FALLBACK_WS_URL = 'ws://localhost:4000/ws';

export const WS_URL = (import.meta.env.VITE_WS_URL as string | undefined) ?? FALLBACK_WS_URL;

/**
 * The REST twin of the socket URL. Render only wakes a sleeping free instance
 * on inbound traffic, so this endpoint doubles as the cold-start probe.
 */
export function healthzUrl(wsUrl: string = WS_URL): string {
  return wsUrl.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/ws\/?$/, '/healthz');
}
