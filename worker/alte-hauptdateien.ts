/**
 * Alte Startseite aus dem Cache – Vorlage aus dem Skill `pwa` (nach mimi_mots B-130), für einen
 * Cloudflare Worker vor den statischen Dateien. Nach `worker/alte-hauptdateien.ts` übernehmen.
 *
 * Eine installierte App kann noch eine alte Startseite aus ihrem Cache zeigen, deren Hauptskript es
 * auf dem Server nicht mehr gibt (gesehen auf iOS 15: weißer Bildschirm, die neue Version übernimmt
 * nie). Statt 404 gibt es dann Skript bzw. Stil der aktuellen Version: Die App startet und holt sich
 * die neue Version. Alle anderen fehlenden Dateien bleiben 404.
 *
 * Einbinden im Worker (braucht in wrangler.jsonc unter "assets" "run_worker_first": true oder
 * mindestens für "/assets/index-*"):
 *
 *   const response = await env.ASSETS.fetch(request);
 *   return (await replaceStaleEntry(request, response, env.ASSETS)) ?? response;
 *
 * Mit "not_found_handling": "single-page-application" liefert Cloudflare für eine fehlende Datei die
 * index.html mit 200 statt 404. Dann eine HTML-Antwort unter STALE_ENTRY vorher als 404 weitergeben
 * (so in kalender, worker/index.ts):
 *
 *   const missing = STALE_ENTRY.test(pathname) && response.headers.get('content-type')?.startsWith('text/html')
 *     ? new Response(null, { status: 404 }) : response;
 *   return (await replaceStaleEntry(request, missing, env.ASSETS)) ?? response;
 */

/** Hauptskript bzw. -stil der App (Name mit Hash, ändert sich mit jeder Version). */
export const STALE_ENTRY = /^\/assets\/index-[\w-]+\.(js|css)$/;

/** Was der Worker von den statischen Dateien braucht (Cloudflare: env.ASSETS). */
export interface AssetFetcher {
  fetch(request: Request): Promise<Response>;
}

/**
 * Liefert Skript bzw. Stil der aktuellen Version, wenn `response` ein 404 für ein altes Hauptskript
 * oder einen alten Hauptstil ist; sonst null (dann die ursprüngliche Antwort verwenden).
 */
export async function replaceStaleEntry(
  request: Request,
  response: Response,
  assets: AssetFetcher,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (response.status !== 404 || !STALE_ENTRY.test(url.pathname)) return null;
  const page = await assets.fetch(new Request(new URL('/', url)));
  if (!page.ok) return null;
  const html = await page.text();
  const match = url.pathname.endsWith('.css')
    ? /<link[^>]*href="\.?(\/assets\/index-[\w-]+\.css)"/.exec(html)
    : /<script[^>]*src="\.?(\/assets\/index-[\w-]+\.js)"/.exec(html); // "./assets/…" bei base: './'
  if (!match || match[1] === url.pathname) return null;
  const asset = await assets.fetch(new Request(new URL(match[1], url), request));
  if (!asset.ok) return null;
  const out = new Response(asset.body, asset);
  out.headers.set('cache-control', 'no-store'); // unter dem alten Namen liegt kein fester Inhalt
  return out;
}
