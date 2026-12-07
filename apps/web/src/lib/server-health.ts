const FALLBACK_WS_URL = 'ws://localhost:4000/ws';

/**
 * Accepts what deployment dashboards usually hold — a bare `https://host`
 * origin — as well as a complete socket URL, then returns `ws(s)://host/ws`.
 * A WebSocket constructor rejects an `https:` scheme, so normalising here keeps
 * both the socket client and the wake probe on one valid URL.
 */
function toSocketUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  const withScheme = trimmed.replace(/^http(s?):\/\//, (_match, secure: string) =>
    secure ? 'wss://' : 'ws://',
  );
  const socketUrl = /^wss?:\/\//.test(withScheme) ? withScheme : `wss://${withScheme}`;
  return /\/ws$/.test(socketUrl) ? socketUrl : `${socketUrl}/ws`;
}

export const WS_URL = toSocketUrl(
  (import.meta.env.VITE_WS_URL as string | undefined) ?? FALLBACK_WS_URL,
);

/** The REST twin of the socket URL. Render only wakes a sleeping free instance on inbound traffic. */
export function healthzUrl(wsUrl: string = WS_URL): string {
  return wsUrl.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/ws\/?$/, '/healthz');
}
