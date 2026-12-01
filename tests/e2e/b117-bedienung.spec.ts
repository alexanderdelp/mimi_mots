// B-117: Bedienung mit beiden Händen – im Elternbereich je Kind umschaltbar zwischen „Mitte“
// (bisher) und „Ränder“: links Lautsprecher und Auge, unten links der Begleiter klein, rechts
// die Uhr und darunter „Wusste ich“/„Noch üben“; die Karten werden größer.
import { expect, isPhone, minSize, test, type Page } from './fixtures';
import { mediaCalls } from './helpers';
import {
  adminView,
  btn,
  listenView,
  openSection,
  prepare,
  revealedView,
  roundView,
  stored,
} from './views';

type Box = { x: number; y: number; width: number; height: number };
const box = async (page: Page, selector: string): Promise<Box> =>
  (await page.locator(selector).first().boundingBox())!;
const plays = async (page: Page) =>
  (await mediaCalls(page)).filter((c) => c.op === 'play').map((c) => c.src);
const round = (page: Page) => page.locator('[data-view="round"]');
const known = '.rating-button[data-rating="known"]';
const practice = '.rating-button[data-rating="practice"]';
const right = (b: Box) => b.x + b.width;
const bottom = (b: Box) => b.y + b.height;

test.describe('B-117 Bedienung mit beiden Händen', () => {
  test('AT-117.2: Seite „Lernrunde“ 🎒 mit „Bedienung“ – Mitte vorgewählt, Ränder je Kind', async ({
    page,
  }) => {
    await prepare(page, {});
    await adminView(page);
    const card = page.locator('.admin__card[data-section="runde"]');
    await expect(card).toContainText('Lernrunde');
    await expect(card).toContainText('🎒');
    await expect(card).toContainText('Bedienung: Mitte');
    await openSection(page, 'Lernrunde');
    await expect(page.locator('.admin__section-title')).toHaveText('Lernrunde');
    const center = btn(page, 'Bedienung Mitte');
    const edges = btn(page, 'Bedienung Ränder');
    await expect(center).toHaveAttribute('aria-pressed', 'true');
    await expect(edges).toHaveAttribute('aria-pressed', 'false');
    await edges.click();
    await expect(edges).toHaveAttribute('aria-pressed', 'true');
    await expect(center).toHaveAttribute('aria-pressed', 'false');
    // gleich groß, wie die anderen Kacheln mindestens 88 px (iPhone 44 px) hoch
    const [a, b] = [await center.boundingBox(), await edges.boundingBox()];
    expect(a!.width).toBeCloseTo(b!.width, 0);
    expect(a!.height).toBeCloseTo(b!.height, 0);
    expect(a!.height).toBeGreaterThanOrEqual(minSize(88) - 0.5);
    await expect.poll(async () => (await stored(page)).controls).toBe('edges');
    await btn(page, 'Zurück').click();
    await expect(card).toContainText('Bedienung: Ränder');
  });

  test('AT-117.3: Ränder beim Sprechen – Lautsprecher links deckt auf und liest vor, kein Auge', async ({
    page,
  }) => {
    await prepare(page, { controls: 'edges' });
    await roundView(page);
    await expect(round(page)).toHaveAttribute('data-controls', 'edges');
    await expect(page.locator('.round__rail--start .speak-button')).toBeVisible();
    await expect(page.locator('.reveal-button')).toHaveCount(0);
    await expect(page.locator('.round__answer .speak-button')).toHaveCount(0);
    // der Lautsprecher steht an derselben Stelle wie beim Hören (Platz des Auges bleibt frei)
    const spacer = await box(page, '.round__rail--start .round__spacer');
    expect(spacer.y).toBeGreaterThan(bottom(await box(page, '.speak-button')));
    await expect(page.locator('.round__rating')).toBeHidden();
    const before = await Promise.all([known, practice, '.round__timer'].map((s) => box(page, s)));
    await btn(page, 'Auf Französisch anhören').click();
    await expect(round(page)).toHaveAttribute('data-revealed', 'true');
    await expect(page.locator('.round__foreign')).not.toHaveText('');
    await expect.poll(async () => (await plays(page)).length).toBe(1);
    // danach liest er so oft vor, wie man tippt
    await btn(page, 'Auf Französisch anhören').click();
    await expect.poll(async () => (await plays(page)).length).toBe(2);
    await expect(btn(page, 'Wusste ich')).toBeVisible();
    await expect(btn(page, 'Noch üben')).toBeVisible();
    // nichts springt beim Aufdecken
    const after = await Promise.all([known, practice, '.round__timer'].map((s) => box(page, s)));
    expect(after).toEqual(before);
    await btn(page, 'Wusste ich').click();
    await expect(round(page)).toHaveAttribute('data-revealed', 'false');
  });

  test('AT-117.4: Ränder beim Hören – Lautsprecher oben liest vor, Auge darunter deckt auf', async ({
    page,
  }) => {
    await prepare(page, { controls: 'edges' });
    await listenView(page);
    const speaker = await box(page, '.round__rail--start .speak-button');
    const eye = await box(page, '.round__rail--start .reveal-button');
    expect(eye.y).toBeGreaterThan(bottom(speaker));
    await expect.poll(async () => (await plays(page)).length).toBe(1); // neues Wort: einmal
    await btn(page, 'Auf Französisch anhören').click();
    await expect.poll(async () => (await plays(page)).length).toBe(2);
    await expect(round(page)).toHaveAttribute('data-revealed', 'false'); // deckt nicht auf
    await btn(page, 'Zeig mir das deutsche Wort').click();
    await expect(round(page)).toHaveAttribute('data-revealed', 'true');
    await expect(page.locator('.reveal-button')).toBeHidden();
    // der Platz des Auges bleibt, der Lautsprecher steht still
    expect(await box(page, '.round__rail--start .speak-button')).toEqual(speaker);
    expect(await box(page, '.round__rail--start .reveal-button')).toEqual(eye);
  });

  test(
    'AT-117.5: Ränder passen – links Knöpfe und Begleiter, rechts Uhr über „Wusste ich“ über „Noch üben“',
    { tag: '@layout' },
    async ({ page }) => {
      await prepare(page, { controls: 'edges' });
      await revealedView(page);
      const view = page.viewportSize()!;
      const speaker = await box(page, '.speak-button');
      const avatar = await box(page, '.round__avatar .avatar');
      const timer = await box(page, '.round__timer');
      const [k, p] = [await box(page, known), await box(page, practice)];
      const cards = await box(page, '.round__cards');
      // links: Lautsprecher und Begleiter, Begleiter unten
      expect(right(speaker)).toBeLessThan(cards.x);
      expect(right(avatar)).toBeLessThanOrEqual(cards.x);
      expect(avatar.y).toBeGreaterThan(bottom(speaker));
      expect(bottom(avatar)).toBeGreaterThan(view.height * 0.85);
      expect(avatar.height).toBeLessThan(view.height * 0.25); // erheblich kleiner als bisher
      // rechts: Uhr oben, darunter „Wusste ich“, darunter „Noch üben“
      for (const b of [timer, k, p]) expect(b.x).toBeGreaterThan(right(cards));
      expect(k.y).toBeGreaterThan(bottom(timer));
      expect(p.y).toBeGreaterThan(bottom(k));
      // gleichwertig: gleich groß, untereinander auf einer Linie
      expect(k.width).toBeCloseTo(p.width, 0);
      expect(k.height).toBeCloseTo(p.height, 0);
      expect(k.x).toBeCloseTo(p.x, 0);
      for (const b of [speaker, k, p]) {
        expect(b.width).toBeGreaterThanOrEqual(minSize(88));
        expect(b.height).toBeGreaterThanOrEqual(minSize(88));
      }
      // die Karten nehmen den größten Teil ein
      expect(cards.width).toBeGreaterThan(view.width * (isPhone() ? 0.55 : 0.6));
    },
  );

  test(
    'AT-117.6: Karten sind bei „Ränder“ größer als bei „Mitte“',
    { tag: '@layout' },
    async ({ page }) => {
      await prepare(page, {});
      await roundView(page);
      const center = await box(page, '.word-card');
      // gleiches Kind, jetzt mit „Ränder“ (wie nach dem Umschalten im Elternbereich)
      await page.evaluate(() => {
        const key = 'mimi-mots:v2';
        const data = JSON.parse(localStorage.getItem(key)!);
        for (const child of data.children) child.controls = 'edges';
        localStorage.setItem(key, JSON.stringify(data));
      });
      await roundView(page);
      await expect(round(page)).toHaveAttribute('data-controls', 'edges');
      const edges = await box(page, '.word-card');
      expect(edges.width * edges.height).toBeGreaterThan(center.width * center.height * 1.15);
    },
  );

  test('AT-117.7: Tutorial mit Ränder – Sprechblase unter den Karten, alle Schritte', async ({
    page,
  }) => {
    await prepare(page, { controls: 'edges', tutorial: true });
    await roundView(page);
    const bubble = page.locator('.tutorial-bubble');
    await expect(bubble).toBeVisible();
    const b = (await bubble.boundingBox())!;
    const cards = await box(page, '.round__cards');
    expect(b.y).toBeGreaterThanOrEqual(bottom(cards)); // verdeckt die Karten nicht
    expect(bottom(b)).toBeLessThanOrEqual(page.viewportSize()!.height);
    let steps = 0;
    while ((await round(page).getAttribute('data-tutorial')) !== null && steps < 20) {
      if ((await round(page).getAttribute('data-tutorial')) === '5') {
        // der Lautsprecher am linken Rand ist eingekreist
        const mark = (await page.locator('.tutorial-mark').boundingBox())!;
        const speaker = await box(page, '.speak-button');
        expect(mark.x).toBeLessThanOrEqual(speaker.x);
        expect(right(mark)).toBeGreaterThanOrEqual(right(speaker));
      }
      await btn(page, 'Weiter').click();
      steps++;
    }
    expect(steps).toBe(10);
    await expect(bubble).toBeHidden();
    // danach haben die Karten wieder die volle Höhe, die Bewertung erscheint erst nach dem Aufdecken
    expect((await box(page, '.round__cards')).height).toBeGreaterThan(cards.height);
    await expect(page.locator('.round__rating')).toBeHidden();
  });
});
