// Avatar: statisches Bild, Posenwechsel nur per Bildtausch (Leitprinzip 4).

export type Companion = 'mimi' | 'mots';
export type Pose = 'ruhig' | 'zeigt' | 'freut' | 'winkt';

export const COMPANIONS: readonly Companion[] = ['mimi', 'mots'];
export const POSES: readonly Pose[] = ['ruhig', 'zeigt', 'freut', 'winkt'];

export const COMPANION_NAMES: Record<Companion, string> = { mimi: 'Mimi', mots: 'Mots' };

const FILE_PREFIX: Record<Companion, string> = { mimi: 'cat', mots: 'pony' };

/** Pose → Dateiname laut anforderungen.md §4. */
const POSE_FILE: Record<Pose, string> = {
  ruhig: 'sitting',
  zeigt: 'pointing',
  freut: 'idle',
  winkt: 'waving',
};

/** B-121: Im Dezember (Ortszeit des Geräts) tragen Mimi und Mots eine Weihnachtsmütze. */
export function isXmas(now: Date = new Date()): boolean {
  return now.getMonth() === 11;
}

/** Mütze jetzt zeigen? Die E2E-Tests legen das über `window.__xmas` fest, damit sie nicht vom
 *  Monat abhängen, in dem sie laufen (tests/e2e/fixtures.ts, Option `xmas`). */
function showXmas(): boolean {
  const forced = (globalThis as { __xmas?: unknown }).__xmas;
  return typeof forced === 'boolean' ? forced : isXmas();
}

/** Adresse eines Avatarbilds; im Dezember die Fassung mit Mütze (B-121, `npm run hats`). */
export function imageUrl(name: string, xmas: boolean = showXmas()): string {
  return xmas
    ? `${import.meta.env.BASE_URL}avatars/xmas/${name}.webp`
    : `${import.meta.env.BASE_URL}avatars/${name}.png`;
}

export function avatarUrl(companion: Companion, pose: Pose): string {
  return imageUrl(`${FILE_PREFIX[companion]}_${POSE_FILE[pose]}`);
}

/** Schlafbild eines Begleiters (B-65, Grafik seit B-77). */
export function sleepingAvatarUrl(companion: Companion): string {
  return imageUrl(`${FILE_PREFIX[companion]}_sleeping`);
}

/** Begleiter beim Radschlagen, für den Hochformat-Hinweis (B-72, Grafik seit B-77). */
export function cartwheelAvatarUrl(companion: Companion): string {
  return imageUrl(`${FILE_PREFIX[companion]}_cartwheel`);
}

/** Beide Begleiter schlafend, für die Schlafseite (B-65). */
export function bothSleepingUrl(): string {
  return imageUrl('both_sleeping');
}

// Vorgeladene Bilder bleiben referenziert, damit der Browser sie im Speicher hält.
const preloaded = new Map<string, HTMLImageElement>();

/** Lädt alle Posen eines Begleiters vor, damit der Bildtausch ohne Verzögerung passiert. */
export function preloadAvatars(companion: Companion): HTMLImageElement[] {
  return POSES.map((pose) => {
    const url = avatarUrl(companion, pose);
    let img = preloaded.get(url);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      img.src = url;
      preloaded.set(url, img);
    }
    return img;
  });
}

export interface AvatarHandle {
  readonly el: HTMLElement;
  readonly pose: Pose;
  setPose(pose: Pose): void;
}

/** Erzeugt eine feste Avatar-Box; die Größe kommt aus CSS (`.avatar`), nicht vom Bild. */
export function createAvatar(companion: Companion, pose: Pose): AvatarHandle {
  preloadAvatars(companion);

  const el = document.createElement('div');
  el.className = 'avatar';
  const img = document.createElement('img');
  img.alt = COMPANION_NAMES[companion];
  img.draggable = false;
  el.append(img);

  let current = pose;
  const show = (p: Pose) => {
    current = p;
    img.src = avatarUrl(companion, p);
    el.dataset.pose = p;
  };
  show(pose);

  return {
    el,
    get pose() {
      return current;
    },
    setPose: show,
  };
}
