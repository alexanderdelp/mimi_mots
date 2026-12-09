/**
 * Alte Startseite aus dem Cache – Vorlage aus dem Skill `pwa` (nach mimi_mots B-130), für einen
 * Cloudflare Worker vor den statischen Dateien. Nach `worker/alte-hauptdateien.ts` übernehmen.
 *
 * Eine installierte App kann noch eine alte Startseite aus ihrem Cache zeigen, deren Hauptskript es
 * auf dem Server nicht mehr gibt (gesehen auf iOS 15: weißer Bildschirm, die neue Version übernimmt
 * nie). Statt 404 gibt es dann Skript bzw. Stil der aktuellen Version: Die App startet und holt sich
 * die neue Version. Alle anderen fehlenden Dateien bleiben 404.
 *
 * Hauptdateien sind die, die die Startseite selbst lädt (`<script src>`, `<link href>` mit .css), erkannt
 * am Namen vor dem Hash: `index-*` bei einem Vite-Eingang, sonst der Name des Eingangs, z. B. `main-*`.
 * Vorausgesetzt sind Vites Standardnamen `[name]-[hash]` mit 8 Zeichen Hash.
 *
 * Einbinden: Projekte ohne eigenen Worker-Code übernehmen `worker-index.ts` als `worker/index.ts` (dort
 * auch die Einstellungen für wrangler.jsonc und der SPA-Modus). Sonst im eigenen Worker:
 *
 *   const response = await env.ASSETS.fetch(request);
 *   return (await replaceStaleEntry(request, response, env.ASSETS)) ?? response;
 *
 * Mit "not_found_handling": "single-page-application" kommt für eine fehlende Datei die index.html mit
 * 200 statt 404. Dann eine HTML-Antwort unter /assets/ vorher zu 404 machen (siehe `worker-index.ts`).
 */

/** Hauptskript bzw. -stil der App: Name des Eingangs, dann der Hash (ändert sich mit jeder Version). */
export const STALE_ENTRY = /^\/assets\/([^/]+)-[\w-]{8}\.(js|css)$/;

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
  const stale = STALE_ENTRY.exec(url.pathname);
  if (response.status !== 404 || !stale) return null;
  const page = await assets.fetch(new Request(new URL('/', url)));
  if (!page.ok) return null;
  const current = findEntry(await page.text(), stale[1], stale[2]);
  if (!current || current === url.pathname) return null;
  const asset = await assets.fetch(new Request(new URL(current, url), request));
  if (!asset.ok) return null;
  const out = new Response(asset.body, asset);
  out.headers.set('cache-control', 'no-store'); // unter dem alten Namen liegt kein fester Inhalt
  return out;
}

/** Pfad der Datei, die die Startseite unter diesem Namen lädt ("./assets/…" bei base: './'). */
function findEntry(html: string, name: string, type: string): string | undefined {
  const links =
    type === 'css'
      ? html.matchAll(/<link[^>]*href="\.?(\/assets\/[^"]+\.css)"/g)
      : html.matchAll(/<script[^>]*src="\.?(\/assets\/[^"]+\.js)"/g);
  for (const [, path] of links) if (STALE_ENTRY.exec(path)?.[1] === name) return path;
  return undefined;
}
