// B-121: Setzt Mimi und Mots für den Dezember eine Weihnachtsmütze auf. Die Mütze ist eine kleine
// Vektorgrafik (unten), die je Bild an Kopf, Größe und Neigung angepasst und fest ins Bild gerechnet
// wird – die Avatare bleiben statische Bilder (Leitprinzip 4). Ergebnis: public/avatars/xmas/<name>.webp
// in derselben Größe wie das Original, damit der Bildtausch nicht springt. WebP statt PNG, damit die
// 13 zusätzlichen Bilder klein bleiben (Leitprinzip 5). Aufruf: npm run hats
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

/** Platzierung je Bild: Mitte der Krempe (x, y in px des Originals), Breite der Krempe (w),
 *  Neigung in Grad (rot, positiv = im Uhrzeigersinn) und ob der Zipfel nach links fällt (left). */
export const HATS = {
  cat_sitting: { x: 206, y: 104, w: 140, rot: -18, left: true },
  cat_pointing: { x: 198, y: 98, w: 140, rot: -16, left: true },
  cat_idle: { x: 206, y: 100, w: 140, rot: -16, left: true },
  cat_waving: { x: 172, y: 100, w: 140, rot: -12, left: true },
  pony_sitting: { x: 214, y: 98, w: 130, rot: -12, left: true },
  pony_pointing: { x: 206, y: 92, w: 128, rot: -10, left: true },
  pony_idle: { x: 252, y: 88, w: 128, rot: -8, left: true },
  pony_waving: { x: 200, y: 86, w: 128, rot: -10, left: true },
  cat_sleeping: { x: 362, y: 152, w: 150, rot: -30, left: true },
  pony_sleeping: { x: 508, y: 122, w: 150, rot: 20, left: false },
  cat_cartwheel: { x: 214, y: 452, w: 170, rot: -58, left: false },
  pony_cartwheel: { x: 214, y: 476, w: 165, rot: -58, left: false },
  both_sleeping: [
    { x: 566, y: 326, w: 160, rot: 24, left: false },
    { x: 1056, y: 150, w: 180, rot: 22, left: false },
  ],
};

/** Mütze im eigenen Koordinatensystem: Krempe 200 breit, Mitte bei (0, 0), Zipfel fällt nach rechts. */
const HAT = `
  <defs>
    <linearGradient id="red" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#E2474D"/><stop offset=".6" stop-color="#C8303A"/><stop offset="1" stop-color="#9E1F2A"/>
    </linearGradient>
    <radialGradient id="fur" cx=".4" cy=".35" r=".75">
      <stop offset="0" stop-color="#FFFFFF"/><stop offset=".7" stop-color="#F4F1F6"/><stop offset="1" stop-color="#DCD6E2"/>
    </radialGradient>
  </defs>
  <path d="M -86 2 C -84 -56 -44 -108 20 -118 C 70 -124 110 -104 124 -68 L 104 -62
           C 94 -86 72 -94 50 -84 C 68 -56 82 -28 86 2 Z" fill="url(#red)" stroke="#7E1822" stroke-width="3" stroke-linejoin="round"/>
  <path d="M -60 -34 C -52 -70 -26 -96 14 -106" fill="none" stroke="#F07A7E" stroke-width="7" stroke-linecap="round" opacity=".55"/>
  <circle cx="116" cy="-62" r="22" fill="url(#fur)" stroke="#BDB5C6" stroke-width="2"/>
  <path d="M -98 8 Q 0 -16 98 8" fill="none" stroke="#BDB5C6" stroke-width="40" stroke-linecap="round"/>
  <path d="M -98 8 Q 0 -16 98 8" fill="none" stroke="url(#fur)" stroke-width="35" stroke-linecap="round"/>
  <g fill="#FFFFFF" opacity=".55">
    <circle cx="-70" cy="-2" r="4"/><circle cx="-38" cy="-8" r="4"/><circle cx="-4" cy="-10" r="4"/>
    <circle cx="32" cy="-8" r="4"/><circle cx="66" cy="-2" r="4"/>
  </g>`;

/** SVG in Bildgröße mit einer oder mehreren Mützen. */
export function hatSvg(width, height, places) {
  const hats = [places]
    .flat()
    .map(({ x, y, w, rot, left }) => {
      const s = w / 200;
      const flip = left ? -1 : 1;
      return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s * flip} ${s})">${HAT}</g>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${hats}</svg>`;
}

export async function renderHats(dir = 'public/avatars', only) {
  await mkdir(join(dir, 'xmas'), { recursive: true });
  for (const [name, places] of Object.entries(HATS)) {
    if (only && !only.includes(name)) continue;
    const src = join(dir, `${name}.png`);
    const { width, height } = await sharp(src).metadata();
    await sharp(src)
      .composite([{ input: Buffer.from(hatSvg(width, height, places)) }])
      .webp({ quality: 82, alphaQuality: 90, effort: 6 })
      .toFile(join(dir, 'xmas', `${name}.webp`));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await renderHats(
    'public/avatars',
    process.argv.slice(2).length ? process.argv.slice(2) : undefined,
  );
}
