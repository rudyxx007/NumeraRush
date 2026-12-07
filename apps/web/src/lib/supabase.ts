import { type Session, createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
// Supabase renamed the public key to "publishable"; accept either env name.
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ??
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;

function hasUsableSupabaseConfig(url: string | undefined, key: string | undefined): boolean {
  if (!url || !key) return false;
  // Templates and unedited .env files contain <project-ref> style placeholders.
  if (url.includes('<') || url.includes('>') || key.includes('<')) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname.includes('.')
    );
  } catch {
    return false;
  }
}

export const isSupabaseConfigured = hasUsableSupabaseConfig(supabaseUrl, supabaseAnonKey);

if (!isSupabaseConfigured) {
  console.warn(
    '[supabase] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are missing. ' +
      'Anonymous sign-in, realtime sync, and matchmaking authentication are disabled.',
  );
}

export const supabase = createClient(
  isSupabaseConfigured && supabaseUrl ? supabaseUrl : 'http://127.0.0.1:54321',
  isSupabaseConfigured && supabaseAnonKey ? supabaseAnonKey : 'public-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  },
);

/** Returns a Supabase session, creating an anonymous one on first visit. */
const DEV_USER_ID_KEY = 'numera-rush:dev-user-id';

function getOrCreateDevUserId(): string {
  try {
    const existing = localStorage.getItem(DEV_USER_ID_KEY);
    if (existing) return existing;
    const id = `dev-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    localStorage.setItem(DEV_USER_ID_KEY, id);
    return id;
  } catch {
    return `dev-${Math.random().toString(36).slice(2, 10)}`;
  }
}

async function createAnonSession(): Promise<Session | null> {
  if (!isSupabaseConfigured) {
    // Dev mode: return a synthetic session so the WebSocket client can authenticate.
    const userId = getOrCreateDevUserId();
    return {
      access_token: `dev:${userId}`,
      refresh_token: '',
      expires_in: 0,
      expires_at: 0,
      token_type: 'bearer',
      user: { id: userId } as Session['user'],
    };
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) {
    console.error('[supabase] getSession failed', error.message);
  }
  if (data.session) {
    // A token that expires mid-handshake would drop the socket right after
    // auth; refresh it while it still has a minute of life left.
    const expiresAtMs = (data.session.expires_at ?? 0) * 1000;
    if (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed.session) return refreshed.session;
    }
    return data.session;
  }

  const { data: anonymous, error: signInError } = await supabase.auth.signInAnonymously();
  if (signInError || !anonymous.session) {
    console.error('[supabase] anonymous sign-in failed', signInError?.message);
    return null;
  }
  return anonymous.session;
}

let pendingSession: Promise<Session | null> | null = null;

/**
 * PowerSync and the socket both ask for credentials during startup. Supabase
 * serializes auth calls behind a browser lock, so one shared sign-in keeps the
 * socket from waiting on a second one — or minting a second anonymous user.
 */
export function ensureAnonSession(): Promise<Session | null> {
  pendingSession ??= createAnonSession().finally(() => {
    pendingSession = null;
  });
  return pendingSession;
}

export async function ensureAccessToken(): Promise<string | null> {
  const session = await ensureAnonSession();
  return session?.access_token ?? null;
}
