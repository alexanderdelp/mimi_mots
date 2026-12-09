// Tests zur Vorlage `alte-hauptdateien.ts` (Skill `pwa`). Mit übernehmen.
import { describe, expect, it } from 'vitest';
import { replaceStaleEntry, type AssetFetcher } from './alte-hauptdateien';

const page =
  '<!doctype html><link rel="stylesheet" href="/assets/index-NEU.css"><script type="module" src="/assets/index-NEU.js"></script>';
const files: Record<string, string> = {
  '/': page,
  '/assets/index-NEU.js': 'console.log("neu")',
  '/assets/index-NEU.css': 'body{}',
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

describe('alte Hauptdateien', () => {
  it('liefert für ein fehlendes altes Hauptskript das der aktuellen Version, ohne Zwischenspeichern', async () => {
    const response = await ask('/assets/index-ALT.js');
    expect(await response?.text()).toBe('console.log("neu")');
    expect(response?.headers.get('cache-control')).toBe('no-store');
  });

  it('ebenso den alten Hauptstil', async () => {
    expect(await (await ask('/assets/index-ALT.css'))?.text()).toBe('body{}');
  });

  it('lässt andere fehlende Dateien und vorhandene Dateien in Ruhe', async () => {
    expect(await ask('/assets/bild-ALT.png')).toBeNull();
    expect(await ask('/assets/index-NEU.js')).toBeNull();
  });

  it('findet die aktuellen Dateien auch bei relativen Links (Vite mit base: "./")', async () => {
    files['/'] = page.replaceAll('"/assets/', '"./assets/');
    try {
      expect(await (await ask('/assets/index-ALT.js'))?.text()).toBe('console.log("neu")');
      expect(await (await ask('/assets/index-ALT.css'))?.text()).toBe('body{}');
    } finally {
      files['/'] = page;
    }
  });
});
