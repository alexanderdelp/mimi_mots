/**
 * B-122: öffentliche Adressen von Neon für den lokalen Proxy des Dev-Servers und der Vorschau.
 * B-133: lokal wie die Vorschauen, nie die Produktion – dieselben Werte stehen in wrangler.jsonc
 * unter `previews.vars` (ein Unit-Test prüft das).
 */
export const NEON_AUTH_URL =
  'https://ep-autumn-brook-bhgsg17w.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth';
export const NEON_DATA_URL =
  'https://ep-autumn-brook-bhgsg17w.apirest.c-10.eu-central-1.aws.neon.tech/neondb/rest/v1';

interface ProxyOptions {
  target: string;
  changeOrigin: boolean;
  rewrite: (path: string) => string;
  cookieDomainRewrite?: Record<string, string>;
  headers?: Record<string, string>;
  configure?: (proxy: {
    on(event: 'proxyReq', fn: (req: { removeHeader(name: string): void }) => void): void;
  }) => void;
}

/**
 * Wie der Worker (worker/index.ts): `/api/auth` → Neon Auth (Cookie ohne Domain, damit es für
 * localhost gilt; Origin = localhost, das Neon Auth von sich aus zulässt), `/api/data` → Data API
 * (ohne Cookies). Nur lokal, wird nicht ausgeliefert.
 */
export function neonProxy(port: number): Record<string, ProxyOptions> {
  const url = (base: string) => new URL(base);
  const auth = url(NEON_AUTH_URL);
  const data = url(NEON_DATA_URL);
  return {
    '/api/auth': {
      target: auth.origin,
      changeOrigin: true,
      rewrite: (path) => auth.pathname + path.slice('/api/auth'.length),
      cookieDomainRewrite: { '*': '' },
      headers: { origin: `http://localhost:${port}` },
    },
    '/api/data': {
      target: data.origin,
      changeOrigin: true,
      rewrite: (path) => data.pathname + path.slice('/api/data'.length),
      configure: (proxy) => proxy.on('proxyReq', (req) => req.removeHeader('cookie')),
    },
  };
}
