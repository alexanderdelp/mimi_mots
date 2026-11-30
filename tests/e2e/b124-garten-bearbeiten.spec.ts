// B-124: Ganzen Garten bearbeiten – alle Blumen als Reihe, eine markieren, Sorte und Stufe ändern,
// hinzufügen, entfernen. Die letzte wächst weiter wie bisher (Fortschritt nur für sie).
import { expect, isPhone, minSize, test, type Page } from './fixtures';
import { hold, openSection, overflow, prepare, settle, stored, storeOnce } from './views';

type Flower = 'sunflower' | 'peony' | 'clematis';
interface Garden {
  plants: { flower: Flower; stage: number }[];
  rounds: number;
  need: number;
}

const BLOOM = 5;
const plant = (flower: Flower, stage: number) => ({ flower, stage });
const strip = (page: Page) => page.getByRole('group', { name: 'Blumen im Garten' });
const tiles = (page: Page) => page.locator('.admin__plant');
const slider = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });

/** Regler per Tipp auf die Griffposition von `to` stellen (wie B-114). */
async function setSlider(page: Page, name: string, to: number) {
  const range = slider(page, name);
  const [min, max] = await range.evaluate((el: HTMLInputElement) => [+el.min, +el.max]);
  const b = (await range.boundingBox())!;
  const thumb = await page
    .locator('.admin__track', { has: range })
    .evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--thumb')));
  const x = b.x + thumb / 2 + ((to - min) / (max - min)) * (b.width - thumb);
  await page.mouse.click(x, b.y + b.height / 2);
  await expect(range).toHaveValue(String(to));
}

async function openGarden(page: Page, garden: Garden) {
  await prepare(page);
  await storeOnce(page, {
    name: 'Lina',
    settings: { companion: 'mimi', language: 'fr', mode: 'speak' },
    progress: { en: {}, fr: {}, ja: {} },
    enabledLanguages: ['en', 'fr', 'ja'],
    rest: { sleeping: [], since: '2026-10-30' },
    garden,
  });
  await page.goto('./');
  await hold(page, '.app-header__icon');
  await openSection(page, 'Garten');
  await settle(page);
}

const GARDEN: Garden = {
  plants: [plant('sunflower', BLOOM), plant('peony', BLOOM), plant('clematis', 2)],
  rounds: 2,
  need: 5,
};

const savedGarden = async (page: Page) => (await stored(page)).garden as Garden;

test.describe('B-124 Ganzen Garten bearbeiten', () => {
  test('AT-124.1: alle Blumen in Pflanzreihenfolge, die letzte ist markiert', async ({ page }) => {
    await openGarden(page, GARDEN);
    await expect(tiles(page)).toHaveCount(3);
    expect(
      await tiles(page).evaluateAll((t) => t.map((x) => `${x.dataset.flower}:${x.dataset.stage}`)),
    ).toEqual(['sunflower:bloom', 'peony:bloom', 'clematis:sprout']);
    await expect(tiles(page).nth(2)).toHaveAttribute('aria-pressed', 'true');
    await expect(tiles(page).nth(0)).toHaveAttribute('aria-pressed', 'false');
    await expect(strip(page).getByRole('button', { name: 'Blume hinzufügen' })).toBeVisible();
  });

  test('AT-124.2: frühere Blume markieren, Sorte und Stufe ändern – nur sie ändert sich', async ({
    page,
  }) => {
    await openGarden(page, GARDEN);
    await tiles(page).nth(0).click();
    await expect(tiles(page).nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(slider(page, 'Blume')).toHaveValue('1'); // Sonnenblume
    await expect(slider(page, 'Stufe')).toHaveValue(String(BLOOM));
    await expect(slider(page, 'Fortschritt')).toBeDisabled(); // nur für die letzte

    await setSlider(page, 'Blume', 3); // Clematis
    await setSlider(page, 'Stufe', 3);
    const garden = await savedGarden(page);
    expect(garden.plants).toEqual([plant('clematis', 3), GARDEN.plants[1], GARDEN.plants[2]]);
    expect(garden.rounds).toBe(2);
    await expect(tiles(page).nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(tiles(page).nth(0)).toHaveAttribute('data-stage', 'plant');

    // die letzte: Fortschritt einstellbar
    await tiles(page).nth(2).click();
    await expect(slider(page, 'Fortschritt')).toBeEnabled();
  });

  test('AT-124.3: „+“ fügt eine blühende Blume vor der wachsenden ein', async ({ page }) => {
    await openGarden(page, GARDEN);
    await strip(page).getByRole('button', { name: 'Blume hinzufügen' }).click();
    await expect(tiles(page)).toHaveCount(4);
    const garden = await savedGarden(page);
    expect(garden.plants.map((p) => p.flower)).toEqual([
      'sunflower',
      'peony',
      'sunflower',
      'clematis',
    ]);
    expect(garden.plants[2].stage).toBe(BLOOM);
    expect(garden.rounds).toBe(2); // die wachsende wächst weiter
    await expect(tiles(page).nth(2)).toHaveAttribute('aria-pressed', 'true');
  });

  test('AT-124.4: „Blume entfernen“ nimmt die markierte heraus', async ({ page }) => {
    await openGarden(page, GARDEN);
    await tiles(page).nth(1).click();
    await page.getByRole('button', { name: 'Blume entfernen', exact: true }).click();
    let garden = await savedGarden(page);
    expect(garden.plants.map((p) => p.flower)).toEqual(['sunflower', 'clematis']);
    expect(garden.rounds).toBe(2);
    // danach ist die letzte markiert; Regler ganz links entfernt auch sie (wie B-114)
    await expect(tiles(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
    // ganz links = entfernen (Regler direkt stellen: der Griff liegt sonst über der Stelle)
    await slider(page, 'Blume').evaluate((el: HTMLInputElement) => {
      el.value = '0';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    garden = await savedGarden(page);
    expect(garden.plants.map((p) => p.flower)).toEqual(['sunflower']);
    expect(garden.rounds).toBe(0);
  });

  test('AT-124.5: Garten aus (kein Samen freigegeben) – Blumen gesperrt', async ({ page }) => {
    await prepare(page);
    await storeOnce(page, {
      name: 'Lina',
      settings: { companion: 'mimi', language: 'fr', mode: 'speak' },
      progress: { en: {}, fr: {}, ja: {} },
      enabledLanguages: ['en', 'fr', 'ja'],
      rest: { sleeping: [], since: '2026-10-30' },
      enabledFlowers: [],
      garden: GARDEN,
    });
    await page.goto('./');
    await hold(page, '.app-header__icon');
    await openSection(page, 'Garten');
    await expect(tiles(page).first()).toBeDisabled();
    await expect(strip(page).getByRole('button', { name: 'Blume hinzufügen' })).toBeDisabled();
  });

  for (const count of [1, 8, 20, 40]) {
    test(`AT-124.6: ${count} Blumen – Seite passt ohne Scrollen, Kacheln groß genug @layout`, async ({
      page,
    }) => {
      const plants = Array.from({ length: count }, (_, i) =>
        plant((['sunflower', 'peony', 'clematis'] as const)[i % 3], i === count - 1 ? 2 : BLOOM),
      );
      await openGarden(page, { plants, rounds: 1, need: 4 });
      await expect(tiles(page)).toHaveCount(count);
      // iPhone: die Reihe wischt seitlich (nur dort), alles andere passt
      const outside = await overflow(page, '[data-view="admin"]');
      const inStrip = await page.evaluate(() => {
        const strip = document.querySelector('.admin__plants')!.getBoundingClientRect();
        return strip.right <= innerWidth + 0.5 && strip.bottom <= innerHeight + 0.5;
      });
      expect(inStrip).toBe(true);
      if (isPhone()) {
        expect(await overflow(page, '.admin__garden > :not(.admin__setting--plants)')).toEqual([]);
        expect(await overflow(page, '.app-header')).toEqual([]);
      } else {
        expect(outside).toEqual([]);
      }
      const sizes = await tiles(page).evaluateAll((t) =>
        t.map((x) => Math.min(x.getBoundingClientRect().width, x.getBoundingClientRect().height)),
      );
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(minSize(44) - 0.5);
    });
  }
});
