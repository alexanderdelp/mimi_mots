// @vitest-environment jsdom
// @vitest-environment node
// B-50: npm run icons rendert die PNG-Icons aus den SVG-Quellen.
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error – reines ESM-Skript ohne Typen
import { ICONS, renderIcons } from '../scripts/render-icons.mjs';
// @ts-expect-error – ebenso: Icons im Wurzelverzeichnis (Skill pwa)
import { FAVICON_SIZES, ROOT_ICONS, renderRootIcons } from '../scripts/render-icons.mjs';

function pngSize(path: string) {
  const buf = readFileSync(path);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('render-icons (AT-50.4)', () => {
  it('rendert alle Icons in der richtigen Größe', async () => {
    const out = mkdtempSync(join(tmpdir(), 'mimi-icons-'));
    try {
      const written: string[] = await renderIcons('public/icons', out);
      expect(written).toHaveLength(4);
      for (const [file, [, size]] of Object.entries(ICONS as Record<string, [string, number]>)) {
        expect(pngSize(join(out, file)), file).toEqual({ width: size, height: size });
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 30_000);

  it('die eingecheckten Icons haben die erwarteten Größen', () => {
    for (const [file, [, size]] of Object.entries(ICONS as Record<string, [string, number]>)) {
      expect(pngSize(join('public/icons', file)), file).toEqual({ width: size, height: size });
    }
  });
});

/** Größen der Bilder in einem ICO (Einträge im Verzeichnis, 0 = 256). */
function icoSizes(path: string) {
  const buf = readFileSync(path);
  expect(buf.readUInt16LE(2), 'Typ Icon').toBe(1);
  return Array.from({ length: buf.readUInt16LE(4) }, (_, i) => buf.readUInt8(6 + 16 * i) || 256);
}

describe('Icons im Wurzelverzeichnis (Skill pwa)', () => {
  it('rendert apple-touch-icon(-precomposed).png und favicon.ico', async () => {
    const out = mkdtempSync(join(tmpdir(), 'mimi-root-icons-'));
    try {
      const written: string[] = await renderRootIcons('public/icons', out);
      expect(written).toHaveLength(3);
      for (const file of ROOT_ICONS as string[]) {
        expect(pngSize(join(out, file)), file).toEqual({ width: 180, height: 180 });
      }
      expect(icoSizes(join(out, 'favicon.ico'))).toEqual(FAVICON_SIZES);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 30_000);

  it('liegen eingecheckt in public/ – dort fragt iOS direkt nach', () => {
    for (const file of ROOT_ICONS as string[]) {
      expect(pngSize(join('public', file)), file).toEqual({ width: 180, height: 180 });
    }
    expect(icoSizes('public/favicon.ico')).toEqual(FAVICON_SIZES);
  });
});
