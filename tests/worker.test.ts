import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import worker, { rewriteCookie, targetUrl, type Env } from '../worker/index';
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
      for (const path of ['/eltern', '/eltern/']) {
        await worker.fetch(new Request(`https://m.example${path}`), env);
        const asked = vi.mocked(env.ASSETS.fetch).mock.calls.at(-1)![0] as Request;
        expect(new URL(asked.url).pathname, path).toBe('/');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('wrangler.jsonc: Worker nur für /api, dieselben Neon-Adressen wie der lokale Proxy', () => {
    const wrangler = readFileSync('wrangler.jsonc', 'utf8');
    expect(wrangler).toMatch(/"main": "\.\/worker\/index\.ts"/);
    expect(wrangler).toMatch(/"run_worker_first": \["\/api\/\*", "\/eltern", "\/eltern\/"\]/);
    expect(wrangler).toContain(`"NEON_AUTH_URL": "${NEON_AUTH_URL}"`);
    expect(wrangler).toContain(`"NEON_DATA_URL": "${NEON_DATA_URL}"`);
    // Vorschauen übernehmen `vars` nicht – dieselben Werte stehen im Block `previews`
    for (const name of ['NEON_AUTH_URL', 'NEON_DATA_URL', 'NEON_AUTH_ORIGIN']) {
      expect(wrangler.match(new RegExp(`"${name}": "[^"]+"`, 'g')), name).toHaveLength(2);
    }
  });
});
