/**
 * B-122: Anmeldung (Neon Auth, Code per Mail) und Datenbank (Neon Data API) über den eigenen
 * Worker – `/api/auth/*` und `/api/data/*` derselben Adresse (worker/index.ts). Nur `fetch`, kein
 * Neon-Paket. Das Sitzungs-Cookie setzt der Worker für die eigene Adresse; das JWT für die
 * Datenbank (gilt etwa 15 Minuten) liegt nur im Speicher.
 */
import type { Pull, Push } from './merge';

export type ApiErrorKind =
  | 'offline' // nicht erreichbar
  | 'session' // nicht (mehr) angemeldet
  | 'forbidden' // Konto nicht freigegeben
  | 'code' // Code falsch oder abgelaufen
  | 'attempts' // zu viele Versuche: neuen Code anfordern
  | 'email' // Mail-Adresse ungültig
  | 'server';

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string = kind,
  ) {
    super(message);
  }
}

export interface Api {
  sendCode(email: string): Promise<void>;
  signIn(email: string, code: string): Promise<{ email: string }>;
  /** Angemeldete Mail-Adresse oder null. */
  session(): Promise<{ email: string } | null>;
  signOut(): Promise<void>;
  pull(since: string | null): Promise<Pull>;
  push(body: Push): Promise<void>;
}

const AUTH = '/api/auth';
const DATA = '/api/data';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

async function errorCode(response: Response): Promise<string> {
  try {
    const body = (await response.clone().json()) as { code?: unknown; message?: unknown };
    return [body.code, body.message].filter((v) => typeof v === 'string').join(' ');
  } catch {
    return '';
  }
}

/** Fehler der Anmeldung (Better Auth) in eine Art übersetzen. */
async function authError(response: Response): Promise<ApiError> {
  const code = (await errorCode(response)).toUpperCase();
  if (code.includes('TOO_MANY') || response.status === 429) return new ApiError('attempts', code);
  if (code.includes('OTP') || code.includes('CODE')) return new ApiError('code', code);
  if (code.includes('EMAIL')) return new ApiError('email', code);
  if (response.status === 401) return new ApiError('session', code);
  return new ApiError('server', `${response.status} ${code}`);
}

/** Ablaufzeit eines JWT (Sekunden seit 1970) oder 0. */
export function jwtExpiry(token: string): number {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(part.padEnd(part.length + ((4 - (part.length % 4)) % 4), '=')));
    return typeof claims.exp === 'number' ? claims.exp : 0;
  } catch {
    return 0;
  }
}

export function createApi(send: Fetch = (i, init) => fetch(i, init), now = () => Date.now()): Api {
  let jwt: string | null = null;

  const call = async (path: string, init?: RequestInit): Promise<Response> => {
    try {
      return await send(path, { credentials: 'same-origin', cache: 'no-store', ...init });
    } catch {
      throw new ApiError('offline');
    }
  };
  const postJson = (path: string, body: unknown) =>
    call(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const token = async (): Promise<string> => {
    if (jwt && jwtExpiry(jwt) * 1000 - now() > 60_000) return jwt;
    const response = await call(`${AUTH}/token`);
    if (response.status === 401) throw new ApiError('session');
    if (!response.ok) throw new ApiError(response.status >= 500 ? 'offline' : 'server');
    const body = (await response.json()) as { token?: unknown };
    if (typeof body.token !== 'string') throw new ApiError('session');
    jwt = body.token;
    return jwt;
  };

  const rpc = async (name: string, body: unknown, retry = true): Promise<Response> => {
    const response = await call(`${DATA}/rpc/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await token()}` },
      body: JSON.stringify(body),
    });
    if (response.status === 401 && retry) {
      jwt = null; // abgelaufen: einmal neu holen
      return rpc(name, body, false);
    }
    if (response.status === 401) throw new ApiError('session');
    if (
      !response.ok &&
      (response.status === 403 || (await errorCode(response)).includes('42501'))
    ) {
      throw new ApiError('forbidden');
    }
    if (response.status >= 500) throw new ApiError('offline');
    if (!response.ok)
      throw new ApiError('server', `${response.status} ${await errorCode(response)}`);
    return response;
  };

  return {
    async sendCode(email) {
      const response = await postJson(`${AUTH}/email-otp/send-verification-otp`, {
        email,
        type: 'sign-in',
      });
      if (!response.ok) throw await authError(response);
    },
    async signIn(email, code) {
      const response = await postJson(`${AUTH}/sign-in/email-otp`, { email, otp: code });
      if (!response.ok) throw await authError(response);
      jwt = null;
      const body = (await response.json()) as { user?: { email?: unknown } };
      return { email: typeof body.user?.email === 'string' ? body.user.email : email };
    },
    async session() {
      const response = await call(`${AUTH}/get-session`);
      if (!response.ok) {
        if (response.status >= 500) throw new ApiError('offline');
        return null;
      }
      const body = (await response.json()) as { user?: { email?: unknown } } | null;
      return typeof body?.user?.email === 'string' ? { email: body.user.email } : null;
    },
    async signOut() {
      jwt = null;
      await postJson(`${AUTH}/sign-out`, {});
    },
    async pull(since) {
      const response = await rpc('sync_pull', { p_since: since });
      return (await response.json()) as Pull;
    },
    async push(body) {
      if (body.children.length === 0 && body.progress.length === 0) return;
      await rpc('sync_push', { p_children: body.children, p_progress: body.progress });
    },
  };
}
