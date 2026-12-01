// B-60/B-61: führt reproduzierbar zu jeder Ansicht und prüft sie im Browser (Überlauf, Kontrast,
// Farben, Schaltflächen, Bewegung). Zufall und Uhr sind festgelegt.
import { expect, type Locator, type Page } from '@playwright/test';
import { CHILD_ID } from './fixtures';
import { fakeMedia, vocabularyIds } from './helpers';
import { EMAIL, fakeNeon, signedIn } from './neon';

/** B-97: gespeicherter Stand mit allen Kindern. */
export const KEY = 'mimi-mots:v2';

/** Ein Kind (B-97) als gespeicherter Stand Version 2. */
export const childStore = (child: object) => ({
  version: 2,
  activeChildId: CHILD_ID,
  children: [
    {
      id: CHILD_ID,
      createdAt: '2026-10-29T08:00:00.000Z',
      updatedAt: '2026-10-29T08:00:00.000Z',
      ...child,
    },
  ],
});

/** Legt einen gespeicherten Stand an, bevor die App lädt – nur beim ersten Laden des Tabs, damit
 *  Neuladen den Stand der App zeigt (B-91: eine Stelle statt Kopien je Test). Ein Objekt ohne
 *  `children` gilt als Daten des einen Kinds (B-97) und wird eingepackt; Texte (z. B. kaputte
 *  Daten) landen unverändert unter `KEY`. */
export async function storeOnce(page: Page, data: object | string) {
  const value =
    typeof data === 'string' ? data : JSON.stringify('children' in data ? data : childStore(data));
  await page.addInitScript(
    ([key, v]) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(key, v);
        sessionStorage.setItem('seeded', '1');
      }
    },
    [KEY, value] as const,
  );
}

/** Gespeicherte Daten des aktiven Kinds (null, wenn nichts gespeichert ist). */
export const stored = (page: Page) =>
  page.evaluate((k) => {
    const data = JSON.parse(localStorage.getItem(k) ?? 'null');
    return data?.children?.find((c: { id: string }) => c.id === data.activeChildId) ?? null;
  }, KEY);

/** Der ganze gespeicherte Stand (Version 2, alle Kinder). */
export const storedAll = (page: Page) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY);
export const TODAY = new Date(2026, 9, 30, 10, 0);

export const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

interface Seed {
  language?: 'en' | 'fr' | 'ja';
  sleeping?: string[];
  /** Tutorial noch nicht gesehen (B-74); sonst gilt es als gesehen. */
  tutorial?: boolean;
  /** Tutorial der Hörrunde noch nicht gesehen (B-89). */
  listenTutorial?: boolean;
  /** B-97: Name des Kinds (null: noch keiner); fehlt er, gilt der der Fixture („Lina“). */
  name?: string | null;
  /** B-97: Begrüßung nicht gleich verlassen. */
  greeting?: boolean;
  /** B-117: Bedienung der Lernrunde („Ränder“); sonst Mitte. */
  controls?: 'center' | 'edges';
}

/** Uhr, Zufall, Audio-Attrappe und gespeicherter Stand – vor dem ersten Laden. */
export async function prepare(page: Page, seed?: Seed) {
  await fakeMedia(page);
  await page.clock.install({ time: TODAY });
  await page.addInitScript(() => {
    let a = 12345;
    Math.random = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
  if (seed?.greeting) await keepGreeting(page);
  if (!seed) return;
  await storeOnce(
    page,
    childStore({
      ...(seed.name !== undefined ? { name: seed.name } : {}),
      settings: { companion: 'mimi', language: seed.language ?? 'fr', mode: 'speak' },
      progress: { en: {}, fr: {}, ja: {} },
      enabledLanguages: ['en', 'fr', 'ja'],
      ...(seed.tutorial ? { tutorialDone: false } : {}),
      ...(seed.listenTutorial ? { listenTutorialDone: false } : {}),
      ...(seed.controls ? { controls: seed.controls } : {}),
      rest: {
        sleeping: seed.sleeping ?? [],
        since: '2026-10-30',
      },
    }),
  );
}

/** B-97: Die Begrüßung bleibt stehen (die Fixture verlässt sie sonst gleich). */
export async function keepGreeting(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __keepGreeting: boolean }).__keepGreeting = true;
  });
}

/** B-97: Begrüßung – mit Namen „Hallo Lina!“, ohne die Namensfrage. */
export async function welcomeView(page: Page) {
  await page.goto('./');
  await expect(page.locator('[data-view="welcome"]')).toBeVisible();
}

/** Gedrückt halten (Long-Press: [×] 600 ms, App-Icon 1 s seit B-113) – über die Testuhr,
 *  `page.clock` muss laufen. Der Standard reicht für beide. */
export async function hold(page: Page, target: string | Locator, ms = 1100) {
  const locator = typeof target === 'string' ? page.locator(target) : target;
  const box = (await locator.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(ms);
  await page.mouse.up();
}

/** Wartet, bis alle Bilder geladen sind und kurze Übergänge vorbei sind. */
export async function settle(page: Page) {
  await page.waitForFunction(() =>
    [...document.images].every(
      (img) => !img.offsetParent || (img.complete && img.naturalWidth > 0),
    ),
  );
  await page.clock.runFor(300);
}

export async function startView(page: Page) {
  await page.goto('./');
  await expect(page.locator('[data-view="start"]')).toBeVisible();
}

const LANGUAGE_NAME = {
  en: 'Englisch',
  fr: 'Französisch',
  ja: 'Japanisch',
} as const;
type Lang = keyof typeof LANGUAGE_NAME;

export async function roundView(page: Page, language: Lang = 'fr') {
  await startView(page);
  await btn(page, LANGUAGE_NAME[language]).click();
  await btn(page, 'Los geht’s').click();
  await expect(page.locator('[data-view="round"]')).toBeVisible();
}

export async function revealedView(page: Page, language: Lang = 'fr') {
  await roundView(page, language);
  await btn(page, `Auf ${LANGUAGE_NAME[language]} anhören`).click();
  await expect(page.locator('.round__foreign')).not.toHaveText('');
}

/** B-89: Hörrunde – Fremdwort steht da, Bildkarte verdeckt. */
export async function listenView(page: Page, language: Lang = 'fr') {
  await startView(page);
  await btn(page, LANGUAGE_NAME[language]).click();
  await btn(page, 'Hören').click();
  await btn(page, 'Los geht’s').click();
  await expect(page.locator('[data-view="round"][data-mode="listen"]')).toBeVisible();
}

export async function listenRevealedView(page: Page, language: Lang = 'fr') {
  await listenView(page, language);
  await btn(page, 'Zeig mir das deutsche Wort').click();
  await expect(page.locator('[data-view="round"]')).toHaveAttribute('data-revealed', 'true');
}

export async function endView(page: Page) {
  await roundView(page);
  await hold(page, '.close-button');
  await expect(page.locator('[data-view="end"]')).toBeVisible();
}

export async function sleepView(page: Page) {
  await page.goto('./');
  await expect(page.locator('[data-view="sleep"]')).toBeVisible();
}

export async function adminView(page: Page) {
  await page.goto('./');
  await hold(page, '.app-header__icon');
  await expect(page.locator('[data-view="admin"] .admin__overview')).toBeVisible();
}

/** B-90: Seiten des Elternbereichs (je eine Karte in der Übersicht). */
export type AdminSection = 'Wörter' | 'Garten' | 'Lernrunde' | 'Begleiter' | 'System' | 'Kinder';

const SECTION_KEY: Record<AdminSection, string> = {
  Wörter: 'woerter',
  Garten: 'garten',
  Lernrunde: 'runde',
  Begleiter: 'begleiter',
  System: 'system',
  Kinder: 'kinder',
};

/** B-90: Seite im Elternbereich öffnen – von einer anderen Seite erst zurück zur Übersicht. */
export async function openSection(page: Page, title: AdminSection) {
  await expect(page.locator('[data-view="admin"]')).toBeVisible();
  const overview = page.locator('[data-view="admin"] .admin__overview');
  if (!(await overview.isVisible())) await btn(page, 'Zurück').click();
  await expect(overview).toBeVisible();
  await page.locator(`.admin__card[data-section="${SECTION_KEY[title]}"]`).click();
  await expect(section(page, title)).toBeVisible();
}

/** B-90: Elternbereich verlassen – von einer Seite erst zur Übersicht, dann hinaus. */
export async function leaveAdmin(page: Page) {
  const overview = page.locator('[data-view="admin"] .admin__overview');
  if (!(await overview.isVisible())) await btn(page, 'Zurück').click();
  await expect(overview).toBeVisible();
  await btn(page, 'Zurück').click();
  await expect(page.locator('[data-view="admin"]')).toHaveCount(0);
}

/** B-90: eine Seite des Elternbereichs (Bereich mit ihrem Titel). */
export const section = (page: Page, title: AdminSection) =>
  page.locator(`[data-view="admin"] [role="region"][aria-label="${title}"]`);

/** B-90: Elternbereich öffnen und gleich eine Seite. */
export const adminSectionView = (title: AdminSection) => async (page: Page) => {
  await adminView(page);
  await openSection(page, title);
};

/** Ansichten für die Prüfungen: Name, Vorbereitung, Weg dorthin. */
export const VIEWS: { name: string; seed?: Seed; open: (page: Page) => Promise<void> }[] = [
  { name: 'begruessung-name', seed: { name: null }, open: welcomeView },
  { name: 'begruessung', seed: { greeting: true, sleeping: ['mots'] }, open: welcomeView },
  { name: 'start-erststart', open: startView },
  { name: 'start-schlafend', seed: { sleeping: ['mimi'] }, open: startView },
  { name: 'tutorial', seed: { tutorial: true }, open: (p) => roundView(p) },
  { name: 'runde-verdeckt', seed: {}, open: (p) => roundView(p) },
  { name: 'runde-en', seed: {}, open: (p) => revealedView(p, 'en') },
  { name: 'runde-fr', seed: {}, open: (p) => revealedView(p, 'fr') },
  ...(['ja'] as const)
    .filter((l) => vocabularyIds(l).length > 0) // B-84: nur Sprachen mit Wörtern
    .map((l) => ({ name: `runde-${l}`, seed: {}, open: (p: Page) => revealedView(p, l) })),
  { name: 'hoerrunde-verdeckt', seed: {}, open: (p) => listenView(p) },
  { name: 'hoerrunde-aufgedeckt', seed: {}, open: (p) => listenRevealedView(p) },
  { name: 'tutorial-hoeren', seed: { listenTutorial: true }, open: (p) => listenView(p) },
  // B-117: Bedienung „Ränder“
  { name: 'raender-verdeckt', seed: { controls: 'edges' }, open: (p) => roundView(p) },
  { name: 'raender-aufgedeckt', seed: { controls: 'edges' }, open: (p) => revealedView(p) },
  { name: 'raender-hoeren', seed: { controls: 'edges' }, open: (p) => listenView(p) },
  {
    name: 'raender-hoeren-aufgedeckt',
    seed: { controls: 'edges' },
    open: (p) => listenRevealedView(p),
  },
  {
    name: 'raender-tutorial',
    seed: { controls: 'edges', tutorial: true },
    open: (p) => roundView(p),
  },
  { name: 'abschluss', seed: {}, open: endView },
  {
    name: 'schlafseite',
    seed: { sleeping: ['mimi', 'mots'] },
    open: sleepView,
  },
  { name: 'elternbereich', seed: {}, open: adminView }, // B-90: Übersicht mit Karten
  { name: 'elternbereich-woerter', seed: {}, open: adminSectionView('Wörter') },
  { name: 'elternbereich-garten', seed: {}, open: adminSectionView('Garten') }, // B-114
  { name: 'elternbereich-runde', seed: {}, open: adminSectionView('Lernrunde') },
  { name: 'elternbereich-begleiter', seed: {}, open: adminSectionView('Begleiter') },
  { name: 'elternbereich-system', seed: {}, open: adminSectionView('System') },
  { name: 'elternbereich-kinder', seed: {}, open: adminSectionView('Kinder') },
  // B-122: Sichern – Code eingeben bzw. angemeldet (Neon als Attrappe)
  {
    name: 'elternbereich-system-code',
    seed: {},
    open: async (page) => {
      await fakeNeon(page);
      await adminSectionView('System')(page);
      await page.getByRole('textbox', { name: 'Mail-Adresse' }).fill(EMAIL);
      await btn(page, 'Code schicken').click();
      await expect(page.getByRole('textbox', { name: 'Code aus der Mail' })).toBeVisible();
    },
  },
  {
    name: 'elternbereich-system-angemeldet',
    seed: {},
    open: async (page) => {
      await fakeNeon(page);
      await signedIn(page);
      await adminSectionView('System')(page);
      await expect(page.locator('.admin__sync-message')).toHaveText(/^Gesichert/);
    },
  },
];

/** Kein Scrollen, kein sichtbares Element über den Rand (Rundungen auf halbe Pixel). */
export const overflow = (page: Page, root = 'body') =>
  page.evaluate((root) => {
    const out: string[] = [];
    const de = document.documentElement;
    if (de.scrollHeight > innerHeight || de.scrollWidth > innerWidth) out.push('Seite scrollt');
    for (const el of document.querySelectorAll<HTMLElement>(`${root} *`)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
      if (el.closest('[hidden]')) continue;
      if (
        r.left < -0.5 ||
        r.top < -0.5 ||
        r.right > innerWidth + 0.5 ||
        r.bottom > innerHeight + 0.5
      ) {
        out.push(`${el.tagName}.${el.getAttribute('class')}`);
      }
    }
    return out;
  }, root);

/** Texte mit zu wenig Kontrast (WCAG 2.1, AA). */
export const lowContrast = (page: Page, root = 'body') =>
  page.evaluate((root) => {
    const rgb = (c: string) => c.match(/[\d.]+/g)!.map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const background = (el: Element | null): number[] => {
      for (; el; el = el.parentElement) {
        const c = rgb(getComputedStyle(el).backgroundColor);
        if (c.length < 4 || c[3] > 0.5) return c;
      }
      return [255, 255, 255];
    };
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(`${root} *`)) {
      const text = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent!.trim())
        .join('');
      if (!text || !el.offsetParent) continue;
      if (el.closest(':disabled, [aria-disabled="true"], [hidden]')) continue;
      const s = getComputedStyle(el);
      const size = parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      const [a, b] = [lum(rgb(s.color)), lum(background(el))].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < (large ? 3 : 4.5)) out.push(`${text} (${ratio.toFixed(2)})`);
    }
    return out;
  }, root);
