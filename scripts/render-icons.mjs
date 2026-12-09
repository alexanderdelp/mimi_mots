// Rendert die PNG-App-Icons aus den SVG-Quellen (npm run icons).
// Icon austauschen: public/icons/icon.svg bzw. icon-maskable.svg ersetzen, dann npm run icons.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

/** Ziel-PNG → [SVG-Quelle, Kantenlänge in px] */
export const ICONS = {
  'icon-180.png': ['icon.svg', 180], // apple-touch-icon
  'icon-192.png': ['icon.svg', 192],
  'icon-512.png': ['icon.svg', 512],
  'icon-maskable-512.png': ['icon-maskable.svg', 512],
};

export async function renderIcons(srcDir, outDir = srcDir) {
  await mkdir(outDir, { recursive: true });
  const written = [];
  for (const [target, [source, size]] of Object.entries(ICONS)) {
    const out = join(outDir, target);
    await render(srcDir, source, size).toFile(out);
    written.push(out);
  }
  return written;
}

/** Icons im Wurzelverzeichnis (Skill pwa): Dort fragt iOS direkt nach. Fehlen sie, liefert der
 *  Server die Startseite, und auf dem Home-Bildschirm erscheint nur ein Buchstabe. */
export const ROOT_ICONS = ['apple-touch-icon.png', 'apple-touch-icon-precomposed.png'];
/** Größen im favicon.ico */
export const FAVICON_SIZES = [16, 32, 48];

const render = (srcDir, source, size) =>
  sharp(join(srcDir, source), { density: Math.ceil((72 * size) / 512) * 2 })
    .resize(size, size)
    .png({ compressionLevel: 9 });

/** ICO-Datei aus PNG-Bildern (seit Windows Vista dürfen die Bilder im ICO PNG sein). */
export function icoFromPngs(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0); // reserviert
  header.writeUInt16LE(1, 2); // Typ: Icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, entry); // Breite (0 = 256)
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1); // Höhe
    header.writeUInt16LE(1, entry + 4); // Farbebenen
    header.writeUInt16LE(32, entry + 6); // Bit je Pixel
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

/** apple-touch-icon(-precomposed).png (180 px) und favicon.ico in `rootDir` (public/). */
export async function renderRootIcons(srcDir, rootDir = dirname(srcDir)) {
  await mkdir(rootDir, { recursive: true });
  const written = [];
  const touch = await render(srcDir, 'icon.svg', 180).toBuffer();
  for (const name of ROOT_ICONS) {
    const out = join(rootDir, name);
    await writeFile(out, touch);
    written.push(out);
  }
  const images = [];
  for (const size of FAVICON_SIZES) {
    images.push({ size, png: await render(srcDir, 'icon.svg', size).toBuffer() });
  }
  const ico = join(rootDir, 'favicon.ico');
  await writeFile(ico, icoFromPngs(images));
  written.push(ico);
  return written;
}

// Direkt aufgerufen: public/icons/ und die Icons im Wurzelverzeichnis public/ neu rendern
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(import.meta.dirname, '..', 'public', 'icons');
  for (const file of await renderIcons(dir)) console.log(`geschrieben: ${file}`);
  for (const file of await renderRootIcons(dir)) console.log(`geschrieben: ${file}`);
}
