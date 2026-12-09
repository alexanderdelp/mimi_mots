/**
 * B-122: Cloudflare-Worker vor den statischen Assets. Seit B-125 läuft jeder Request zuerst hier
 * durch (`assets.run_worker_first: true` in wrangler.jsonc):
 *
 * - `http://` → dauerhaft auf `https://` umleiten (B-125: nur unter https gibt es Service Worker,
 *   also Offline); https-Antworten tragen HSTS, damit der Browser künftig gleich https nimmt.
 *   Lokal (`wrangler dev` auf localhost) bleibt http erlaubt.
 * - `/eltern` (B-123) → Startseite, die App öffnet den Elternbereich.
 * - alles andere → statische Assets.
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
 *
 * Skill neon: Der Cron `SICHERUNG_CRON` sichert die Datenbank täglich nach R2 (`sicherung.ts`). Nur in
 * Produktion: Bindung, Cron und Secret stehen in wrangler.jsonc oben, nicht im Block `previews`.
 */
import { isParentPath } from '../src/desk';
import { replaceStaleEntry } from './alte-hauptdateien';
import { neonDb } from './db';
import { sichereDatenbank, type Ablage, type Bericht, type SicherungsDb } from './sicherung';

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** z. B. https://ep-….neonauth.….neon.tech/neondb/auth */
  NEON_AUTH_URL: string;
  /** z. B. https://ep-….apirest.….neon.tech/neondb/rest/v1 */
  NEON_DATA_URL: string;
  /** Bei Neon Auth eingetragene Adresse, z. B. https://mimimots.bytekaska.de */
  NEON_AUTH_ORIGIN: string;
  /** R2-Bucket für die tägliche Sicherung (nur Produktion) */
  SICHERUNG?: Ablage;
  /** Secret: Rolle, die trotz RLS alle Zeilen liest (nur Produktion, docs/betrieb.md) */
  SICHERUNG_DATABASE_URL?: string;
}

/** Cron der täglichen Sicherung (UTC), derselbe Ausdruck wie in wrangler.jsonc. */
export const SICHERUNG_CRON = '17 3 * * *';

/**
 * Cron: Datenbank nach R2 sichern. Fehlt Bucket oder Adresse (Vorschau, lokal ohne .dev.vars),
 * passiert nichts außer einer Warnung. Ein Fehler beim Sichern wird geworfen – der Lauf steht dann im
 * Dashboard als fehlgeschlagen, statt still zu fehlen.
 */
export async function runScheduled(
  cron: string,
  env: Env,
  connect: (url: string) => SicherungsDb = neonDb,
): Promise<Bericht | null> {
  if (cron !== SICHERUNG_CRON) return null;
  if (!env.SICHERUNG || !env.SICHERUNG_DATABASE_URL) {
    console.warn('sicherung: nicht eingerichtet (SICHERUNG oder SICHERUNG_DATABASE_URL fehlt)');
    return null;
  }
  try {
    const bericht = await sichereDatenbank(connect(env.SICHERUNG_DATABASE_URL), env.SICHERUNG);
    const zeilen = bericht.tabellen.map((t) => `${t.name} ${t.zeilen}`).join(', ');
    console.log(`sicherung: ${bericht.datei} (${bericht.bytes} Bytes; ${zeilen})`);
    return bericht;
  } catch (error) {
    console.error('sicherung fehlgeschlagen', error); // ohne Adresse
    throw error;
  }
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

/** Hosts der lokalen Entwicklung: dort kein https. */
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/** B-125: HSTS für ein Jahr – ohne `includeSubDomains`, jede Adresse (Vorschauen) für sich. */
export const HSTS = 'max-age=31536000';

/** B-125: http → https mit demselben Pfad und derselben Query; GET/HEAD 301, sonst 308 (behält
 *  Methode und Inhalt). `null`, wenn schon https oder lokal. */
export function httpsRedirect(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.protocol !== 'http:' || LOCAL.has(url.hostname)) return null;
  url.protocol = 'https:';
  const status = request.method === 'GET' || request.method === 'HEAD' ? 301 : 308;
  return new Response(null, { status, headers: { location: url.href } });
}

function withHsts(response: Response, url: URL): Response {
  if (url.protocol !== 'https:') return response;
  const out = new Response(response.body, response);
  out.headers.set('strict-transport-security', HSTS);
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const redirect = httpsRedirect(request);
    if (redirect) return redirect;
    return withHsts(await route(request, env), new URL(request.url));
  },
  async scheduled(event: { cron: string }, env: Env): Promise<void> {
    await runScheduled(event.cron, env);
  },
};

/** Wohin ein https-Request geht: Neon (Anmeldung, Daten), /eltern oder die Assets. */
async function route(request: Request, env: Env): Promise<Response> {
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
  // B-129: /index.html ebenso direkt (statt 307 auf /) – der Service Worker speichert diese Adresse;
  // eine umgeleitete Antwort lehnt Safari beim Öffnen der App ab (weißer Bildschirm)
  if (isParentPath(pathname) || pathname === '/index.html') {
    return env.ASSETS.fetch(new Request(new URL('/', request.url), request));
  }
  // B-130: Verlangt eine alte Startseite aus dem Cache ein Hauptskript bzw. einen Hauptstil, den es
  // nicht mehr gibt, kommt die aktuelle Fassung (Vorlage aus dem Skill pwa, alte-hauptdateien.ts).
  // Kein SPA-Modus in wrangler.jsonc: Fehlende Dateien kommen hier als 404 an.
  const response = await env.ASSETS.fetch(request);
  return (await replaceStaleEntry(request, response, env.ASSETS)) ?? response;
}
