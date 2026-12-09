// Tests zur Vorlage `alte-hauptdateien.ts` (Skill `pwa`). Mit übernehmen.
import { describe, expect, it } from 'vitest';
import { replaceStaleEntry, type AssetFetcher } from './alte-hauptdateien';

// Dateinamen wie bei Vite: Name, „-“ und ein Hash aus 8 Zeichen (der selbst „-“ enthalten kann)
const page =
  '<!doctype html><link rel="stylesheet" href="/assets/index-NEU-hash.css"><script type="module" src="/assets/index-NEU-hash.js"></script>';
const files: Record<string, string> = {
  '/': page,
  '/assets/index-NEU-hash.js': 'console.log("neu")',
  '/assets/index-NEU-hash.css': 'body{}',
  '/assets/main-NEU-hash.js': 'console.log("main neu")',
  '/assets/main-NEU-hash.css': 'main{}',
};
const assets: AssetFetcher = {
  fetch: async (request) => {
    const body = files[new URL(request.url).pathname];
    return body === undefined ? new Response('fehlt', { status: 404 }) : new Response(body);
  },
};
const ask = async (path: string) => {
  const request = new Request(`https://app.example${path}`);
  return replaceStaleEntry(request, await assets.fetch(request), assets);
};
async function withPage(html: string, check: () => Promise<void>) {
  files['/'] = html;
  try {
    await check();
  } finally {
    files['/'] = page;
  }
}

describe('alte Hauptdateien', () => {
  it('liefert für ein fehlendes altes Hauptskript das der aktuellen Version, ohne Zwischenspeichern', async () => {
    const response = await ask('/assets/index-ALT-hash.js');
    expect(await response?.text()).toBe('console.log("neu")');
    expect(response?.headers.get('cache-control')).toBe('no-store');
  });

  it('ebenso den alten Hauptstil', async () => {
    expect(await (await ask('/assets/index-ALT-hash.css'))?.text()).toBe('body{}');
  });

  it('lässt andere fehlende Dateien und vorhandene Dateien in Ruhe', async () => {
    expect(await ask('/assets/bild-ALT-hash.png')).toBeNull();
    expect(await ask('/assets/index-NEU-hash.js')).toBeNull();
  });

  it('ersetzt nur, was die Startseite unter gleichem Namen lädt (kein Nachladeteil durch das Hauptskript)', async () => {
    expect(await ask('/assets/App-ALT-hash.js')).toBeNull();
    expect(await ask('/assets/index-legacy-ALT-hash.js')).toBeNull();
  });

  it('findet die aktuellen Dateien auch bei relativen Links (Vite mit base: "./")', async () => {
    await withPage(page.replaceAll('"/assets/', '"./assets/'), async () => {
      expect(await (await ask('/assets/index-ALT-hash.js'))?.text()).toBe('console.log("neu")');
      expect(await (await ask('/assets/index-ALT-hash.css'))?.text()).toBe('body{}');
    });
  });

  it('findet das Hauptskript auch unter anderem Namen (mehrere Vite-Eingänge, z. B. main-*.js)', async () => {
    await withPage(page.replaceAll('/index-', '/main-'), async () => {
      expect(await (await ask('/assets/main-ALT-hash.js'))?.text()).toBe('console.log("main neu")');
      expect(await (await ask('/assets/main-ALT-hash.css'))?.text()).toBe('main{}');
      expect(await ask('/assets/index-ALT-hash.js')).toBeNull();
    });
  });
});
