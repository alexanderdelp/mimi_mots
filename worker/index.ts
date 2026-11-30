/**
 * B-122: Cloudflare-Worker vor den statischen Assets. Nur `/api/*` (und seit B-123 `/eltern`) landet hier
 * (`assets.run_worker_first` in wrangler.jsonc), alles andere liefert Cloudflare direkt aus.
 *
 * - `/api/auth/*` → Neon Auth. Das Sitzungs-Cookie gehört so zur eigenen Adresse – Safari
 *   behielte ein Cookie von neon.tech nicht (Nutzerentscheidung 2026-11-29).
 * - `/api/data/*` → Neon Data API (PostgREST) mit dem JWT aus `Authorization`; Cookies gehen
 *   dort nicht hin.
 *
 * Neon Auth prüft den `Origin` gegen die Trusted Domains. Der Worker lässt schreibende Requests
 * nur von der eigenen Adresse zu (Schutz vor fremden Seiten) und meldet sie bei Neon dann mit
 * der Produktionsadresse – so funktionieren auch die Vorschauen `<branch>.mimimots.bytekaska.de`,
 * ohne dass jede einzeln eingetragen werden muss.
 */
import { isParentPath } from '../src/desk';

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** z. B. https://ep-….neonauth.….neon.tech/neondb/auth */
  NEON_AUTH_URL: string;
  /** z. B. https://ep-….apirest.….neon.tech/neondb/rest/v1 */
  NEON_DATA_URL: string;
  /** Bei Neon Auth eingetragene Adresse, z. B. https://mimimots.bytekaska.de */
  NEON_AUTH_ORIGIN: string;
}

const AUTH_PREFIX = '/api/auth';
const DATA_PREFIX = '/api/data';

/** Header, die nicht weitergereicht werden (Verbindung, Cloudflare, Host). */
const DROP_REQUEST = ['host', 'origin', 'referer', 'cookie', 'cf-connecting-ip', 'x-forwarded-for'];

/** Set-Cookie für die eigene Adresse: ohne `Domain`, damit es für den Worker-Host gilt. */
export function rewriteCookie(cookie: string): string {
  return cookie
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !/^domain=/i.test(part))
    .join('; ');
}

/** Ziel-URL: Basis plus der Pfad hinter dem Präfix, mit Query. */
export function targetUrl(base: string, prefix: string, url: URL): string {
  return base.replace(/\/$/, '') + url.pathname.slice(prefix.length) + url.search;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function proxy(
  request: Request,
  base: string,
  prefix: string,
  options: { cookies: boolean; origin: string | null },
  send: (request: Request) => Promise<Response> = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  if (!SAFE.has(request.method) && origin !== url.origin) {
    return new Response('forbidden', { status: 403 });
  }
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!DROP_REQUEST.includes(key.toLowerCase())) headers.set(key, value);
  });
  if (options.cookies) {
    const cookie = request.headers.get('cookie');
    if (cookie) headers.set('cookie', cookie);
  }
  if (options.origin) headers.set('origin', options.origin);
  const upstream = await send(
    new Request(targetUrl(base, prefix, url), {
      method: request.method,
      headers,
      body: SAFE.has(request.method) ? undefined : await request.arrayBuffer(),
      redirect: 'manual',
    }),
  );
  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    const name = key.toLowerCase();
    if (name === 'set-cookie' || name.startsWith('access-control-')) return;
    out.set(key, value);
  });
  if (options.cookies) {
    for (const cookie of upstream.headers.getSetCookie())
      out.append('set-cookie', rewriteCookie(cookie));
  }
  out.set('cache-control', 'no-store');
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/') && !(env.NEON_AUTH_URL && env.NEON_DATA_URL)) {
      // Einstellung fehlt (z. B. `vars` nicht im Block `previews`): klarer Fehler statt Absturz
      return new Response('not configured', { status: 503 });
    }
    if (pathname === AUTH_PREFIX || pathname.startsWith(`${AUTH_PREFIX}/`)) {
      return proxy(request, env.NEON_AUTH_URL, AUTH_PREFIX, {
        cookies: true,
        origin: env.NEON_AUTH_ORIGIN,
      });
    }
    if (pathname.startsWith(`${DATA_PREFIX}/`)) {
      return proxy(request, env.NEON_DATA_URL, DATA_PREFIX, { cookies: false, origin: null });
    }
    if (pathname.startsWith('/api/')) return new Response('not found', { status: 404 });
    // B-123: /eltern ist dieselbe App (öffnet den Elternbereich direkt) – Startseite ausliefern
    if (isParentPath(pathname)) {
      return env.ASSETS.fetch(new Request(new URL('/', request.url), request));
    }
    return env.ASSETS.fetch(request);
  },
};
