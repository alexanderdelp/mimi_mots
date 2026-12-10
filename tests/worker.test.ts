import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import * as hauptmodul from '../worker/index';
import worker, { httpsRedirect, rewriteCookie, targetUrl, type Env } from '../worker/index';
import { SICHERUNG_CRON } from '../worker/werte';
import { NEON_AUTH_URL, NEON_DATA_URL } from '../tools/neon';

const env: Env = {
  ASSETS: { fetch: vi.fn(async () => new Response('asset')) },
  NEON_AUTH_URL: 'https://auth.example/neondb/auth',
  NEON_DATA_URL: 'https://data.example/neondb/rest/v1',
  NEON_AUTH_ORIGIN: 'https://mimimots.bytekaska.de',
};

describe('B-122 Worker vor Neon', () => {
  it('Set-Cookie ohne Domain, damit es für die eigene Adresse gilt', () => {
    expect(
      rewriteCookie(
        '__Secure-neon-auth.session_token=abc; Path=/; Domain=.neon.tech; HttpOnly; Secure; SameSite=None',
      ),
    ).toBe('__Secure-neon-auth.session_token=abc; Path=/; HttpOnly; Secure; SameSite=None');
  });

  it('Ziel-URL: Pfad hinter dem Präfix samt Query', () => {
    expect(
      targetUrl(
        'https://a.example/x/',
        '/api/auth',
        new URL('https://m.example/api/auth/get-session?q=1'),
      ),
    ).toBe('https://a.example/x/get-session?q=1');
  });

  it('Anmeldung: Cookie hin und zurück, Origin der Produktion, nur von der eigenen Adresse', async () => {
    const fetchMock = vi.fn(async (request: Request) => {
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', 'a=1; Domain=auth.example; Path=/; Secure');
      headers.append('access-control-allow-origin', '*');
      return new Response(JSON.stringify({ url: request.url }), { headers });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const ok = await worker.fetch(
        new Request('https://feat-x.mimimots.bytekaska.de/api/auth/sign-in/email-otp', {
          method: 'POST',
          headers: { origin: 'https://feat-x.mimimots.bytekaska.de', cookie: 'a=0' },
          body: '{}',
        }),
        env,
      );
      const sent = fetchMock.mock.calls[0][0];
      expect(sent.url).toBe('https://auth.example/neondb/auth/sign-in/email-otp');
      expect(sent.headers.get('origin')).toBe('https://mimimots.bytekaska.de');
      expect(sent.headers.get('cookie')).toBe('a=0');
      expect(ok.headers.getSetCookie()).toEqual(['a=1; Path=/; Secure']);
      expect(ok.headers.get('access-control-allow-origin')).toBeNull();
      expect(ok.headers.get('cache-control')).toBe('no-store');

      const foreign = await worker.fetch(
        new Request('https://mimimots.bytekaska.de/api/auth/sign-out', {
          method: 'POST',
          headers: { origin: 'https://boese.example' },
        }),
        env,
      );
      expect(foreign.status).toBe(403);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Datenbank: JWT geht mit, Cookies nicht; alles andere sind Assets', async () => {
    const fetchMock = vi.fn(async () => new Response('[]'));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await worker.fetch(
        new Request('https://mimimots.bytekaska.de/api/data/rpc/sync_pull', {
          method: 'POST',
          headers: {
            origin: 'https://mimimots.bytekaska.de',
            authorization: 'Bearer t',
            cookie: 'geheim=1',
          },
          body: '{}',
        }),
        env,
      );
      const sent = (fetchMock.mock.calls[0] as unknown as [Request])[0];
      expect(sent.url).toBe('https://data.example/neondb/rest/v1/rpc/sync_pull');
      expect(sent.headers.get('authorization')).toBe('Bearer t');
      expect(sent.headers.get('cookie')).toBeNull();
      expect((await worker.fetch(new Request('https://m.example/api/x'), env)).status).toBe(404);
      expect(await (await worker.fetch(new Request('https://m.example/'), env)).text()).toBe(
        'asset',
      );
      // B-123: /eltern liefert die Startseite (index.html) aus
      // B-129: /index.html ebenso, ohne Umleitung
      for (const path of ['/eltern', '/eltern/', '/index.html']) {
        await worker.fetch(new Request(`https://m.example${path}`), env);
        const asked = vi.mocked(env.ASSETS.fetch).mock.calls.at(-1)![0] as Request;
        expect(new URL(asked.url).pathname, path).toBe('/');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('wrangler.jsonc: Worker vor allen Requests (B-125), Neon-Adressen in vars und previews.vars', () => {
    const wrangler = readFileSync('wrangler.jsonc', 'utf8');
    expect(wrangler).toMatch(/"main": "\.\/worker\/index\.ts"/);
    expect(wrangler).toMatch(/"run_worker_first": true/);
    // Vorschauen übernehmen `vars` nicht – eigene Werte stehen im Block `previews`
    for (const name of ['NEON_AUTH_URL', 'NEON_DATA_URL', 'NEON_AUTH_ORIGIN']) {
      expect(wrangler.match(new RegExp(`"${name}": "[^"]+"`, 'g')), name).toHaveLength(2);
    }
  });
});

/** wrangler.jsonc ohne Kommentarzeilen und Kommas am Ende (reicht für diese Datei). */
function wranglerConfig() {
  const text = readFileSync('wrangler.jsonc', 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
    .replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(text) as {
    vars: Record<string, string>;
    previews: Record<string, unknown> & { vars: Record<string, string> };
    triggers?: { crons: string[] };
    r2_buckets?: unknown[];
  };
}

/** Neon-Endpunkt einer Adresse (ep-…): gleicher Endpunkt = gleiche Datenbank. */
const endpoint = (url: string) => new URL(url).hostname.split('.')[0];

describe('Skill neon: Vorschau ohne echte Daten, Sicherung nur in Produktion', () => {
  // Bekannter Fehler „Vorschau an echten Daten“ (Skill neon), behoben mit B-133
  it('Vorschauen und der lokale Proxy hängen nie an der Datenbank der Produktion', () => {
    const { vars, previews } = wranglerConfig();
    for (const name of ['NEON_AUTH_URL', 'NEON_DATA_URL']) {
      expect(endpoint(previews.vars[name]!), name).not.toBe(endpoint(vars[name]!));
    }
    expect(endpoint(previews.vars.NEON_AUTH_URL!)).toBe(endpoint(previews.vars.NEON_DATA_URL!));
    expect(endpoint(vars.NEON_AUTH_URL!)).toBe(endpoint(vars.NEON_DATA_URL!));
    // lokal (Dev-Server, vite preview) wie die Vorschau
    expect(NEON_AUTH_URL).toBe(previews.vars.NEON_AUTH_URL);
    expect(NEON_DATA_URL).toBe(previews.vars.NEON_DATA_URL);
    // Neon Auth der Vorschau kennt main.mimimots… als Trusted Domain, Produktion die eigene Adresse
    expect(vars.NEON_AUTH_ORIGIN).toBe('https://mimimots.bytekaska.de');
    expect(previews.vars.NEON_AUTH_ORIGIN).toBe('https://main.mimimots.bytekaska.de');
  });

  it('Sicherung: Cron und Bucket (EU) nur oben, nie im Block previews', () => {
    const config = wranglerConfig();
    expect(config.triggers?.crons).toEqual([SICHERUNG_CRON]);
    expect(config.r2_buckets).toEqual([
      { binding: 'SICHERUNG', bucket_name: 'mimimots-sicherung', jurisdiction: 'eu' },
    ]);
    expect(config.previews.triggers).toBeUndefined();
    expect(config.previews.r2_buckets).toBeUndefined();
  });

  it('Hauptmodul exportiert nur Funktionen und den Handler – sonst startet wrangler dev nicht', () => {
    for (const [name, wert] of Object.entries(hauptmodul)) {
      if (name === 'default') continue;
      expect(typeof wert, name).toBe('function');
    }
  });

  it('.dev.vars (lokale Secrets) steht nicht im Repo', () => {
    const ignore = readFileSync('.gitignore', 'utf8').split('\n');
    expect(ignore).toContain('.dev.vars');
  });
});

describe('B-125 nur https', () => {
  it('AT-125.1/AT-134.2: http leitet dauerhaft auf https um – Pfad und Query bleiben', async () => {
    for (const host of [
      'mimimots.bytekaska.de',
      'main.mimimots.bytekaska.de',
      'feat-b-125-nur-https.mimimots.bytekaska.de',
    ]) {
      const res = await worker.fetch(new Request(`http://${host}/eltern?x=1`), env);
      expect(res.status, host).toBe(301);
      expect(res.headers.get('location')).toBe(`https://${host}/eltern?x=1`);
    }
    // ohne Assets oder Neon zu fragen
    vi.mocked(env.ASSETS.fetch).mockClear();
    await worker.fetch(new Request('http://mimimots.bytekaska.de/assets/index.js'), env);
    expect(env.ASSETS.fetch).not.toHaveBeenCalled();
  });

  it('AT-125.1: POST über http behält Methode und Inhalt (308)', () => {
    const res = httpsRedirect(
      new Request('http://mimimots.bytekaska.de/api/auth/sign-in', { method: 'POST', body: '{}' }),
    )!;
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://mimimots.bytekaska.de/api/auth/sign-in');
    expect(httpsRedirect(new Request('http://m.example/', { method: 'HEAD' }))!.status).toBe(301);
  });

  it('AT-134.1: kein eigenes HSTS (Zeit aus der Zone), Inhalt, Status und Header bleiben', async () => {
    vi.mocked(env.ASSETS.fetch).mockResolvedValueOnce(
      new Response('fehlt', { status: 404, headers: { 'content-type': 'text/plain' } }),
    );
    const res = await worker.fetch(new Request('https://mimimots.bytekaska.de/x.png'), env);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('fehlt');
    expect(res.headers.get('content-type')).toBe('text/plain');
    expect(res.headers.get('strict-transport-security')).toBeNull();
    const page = await worker.fetch(new Request('https://mimimots.bytekaska.de/eltern'), env);
    expect(page.status).toBe(200);
    expect(page.headers.get('strict-transport-security')).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}')),
    );
    try {
      const api = await worker.fetch(
        new Request('https://mimimots.bytekaska.de/api/auth/get-session'),
        env,
      );
      expect(api.status).toBe(200);
      expect(api.headers.get('strict-transport-security')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('AT-125.4/AT-134.2: lokal (wrangler dev) bleibt http erlaubt, ohne HSTS', async () => {
    for (const host of ['localhost:8787', '127.0.0.1:8787', '[::1]:8787']) {
      expect(httpsRedirect(new Request(`http://${host}/`)), host).toBeNull();
      const res = await worker.fetch(new Request(`http://${host}/`), env);
      expect(res.status, host).toBe(200);
      expect(res.headers.get('strict-transport-security')).toBeNull();
    }
  });
});

describe('B-130 alte Startseite aus dem Cache', () => {
  // Dateinamen wie bei Vite: Name, „-“ und ein Hash aus 8 Zeichen (alte-hauptdateien.ts erkennt
  // Hauptdateien daran)
  const PAGE = `<script type="module" crossorigin src="/assets/index-NEU1hash.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-NEU2hash.css">`;
  const assets: Env = {
    ...env,
    ASSETS: {
      fetch: vi.fn(async (request: Request) => {
        const path = new URL(request.url).pathname;
        if (path === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
        if (path === '/assets/index-NEU1hash.js') {
          return new Response('neues skript', {
            headers: { 'content-type': 'text/javascript', 'cache-control': 'public' },
          });
        }
        if (path === '/assets/index-NEU2hash.css') {
          return new Response('neuer stil', { headers: { 'content-type': 'text/css' } });
        }
        return new Response('fehlt', { status: 404 });
      }),
    },
  };

  it('AT-130.1: fehlendes altes Hauptskript → Skript der aktuellen Version, nicht zwischengespeichert', async () => {
    const res = await worker.fetch(
      new Request('https://mimimots.bytekaska.de/assets/index-BSb1mA94.js'),
      assets,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('neues skript');
    expect(res.headers.get('content-type')).toBe('text/javascript');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('strict-transport-security')).toBeNull();
  });

  it('AT-130.2: ebenso der alte Stil', async () => {
    const res = await worker.fetch(
      new Request('https://mimimots.bytekaska.de/assets/index-BVXADr-l.css'),
      assets,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('neuer stil');
    expect(res.headers.get('content-type')).toBe('text/css');
  });

  it('AT-130.3: andere fehlende Dateien bleiben 404', async () => {
    for (const path of ['/assets/other-abc.js', '/audio/en/xyz.mp3', '/assets/index-abc.png']) {
      const res = await worker.fetch(new Request(`https://mimimots.bytekaska.de${path}`), assets);
      expect(res.status, path).toBe(404);
    }
  });
});
