// B-126: Zwei neue Blumen – Weihnachtsstern (rot) und Schneestern (weiß). Neue Kinder haben alle
// fünf Samen; gespeicherte Auswahl aus der Zeit mit drei Samen bleibt, wie sie war.
import { expect, isPhone, minSize, test, type Page } from './fixtures';
import {
  btn,
  hold,
  openSection,
  overflow,
  prepare,
  roundView,
  settle,
  stored,
  storeOnce,
} from './views';

type Flower = 'sunflower' | 'peony' | 'clematis' | 'poinsettia' | 'snowstar';
interface Garden {
  plants: { flower: Flower; stage: number }[];
  rounds: number;
  need: number;
}

const NAMES = ['Sonnenblume', 'Pfingstrose', 'Stern-Clematis', 'Weihnachtsstern', 'Schneestern'];
const view = (page: Page, name: string) => page.locator(`[data-view="${name}"]`);
const plant = (flower: Flower, stage: number) => ({ flower, stage });

async function seed(page: Page, extra: { enabledFlowers?: Flower[]; garden?: Garden } = {}) {
  await prepare(page);
  await storeOnce(page, {
    name: 'Lina',
    settings: { companion: 'mimi', language: 'fr', mode: 'speak' },
    progress: { en: {}, fr: {}, ja: {} },
    enabledLanguages: ['en', 'fr', 'ja'],
    rest: { sleeping: [], since: '2026-10-30' },
    ...extra,
  });
}

async function openGarden(page: Page) {
  await page.goto('./');
  await hold(page, '.app-header__icon');
  await openSection(page, 'Garten');
  await settle(page);
}

async function completeRound(page: Page) {
  await roundView(page);
  await page.clock.fastForward(5 * 60_000 + 1000);
  await page.clock.runFor(300);
  await btn(page, 'Auf Französisch anhören').click();
  await btn(page, 'Wusste ich').click();
  await expect(view(page, 'end')).toBeVisible();
}

test.describe('B-126 Weihnachtsstern und Schneestern', () => {
  test('AT-126.1: Elternbereich – fünf Samen, alle markiert, gleich groß, Seite passt @layout', async ({
    page,
  }) => {
    await seed(page);
    await openGarden(page);
    const sizes = new Set<string>();
    for (const name of NAMES) {
      const tile = btn(page, name);
      await expect(tile).toHaveAttribute('aria-pressed', 'true');
      const box = (await tile.boundingBox())!;
      expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(minSize(88));
      sizes.add(`${Math.round(box.width)}x${Math.round(box.height)}`);
    }
    expect(sizes.size).toBe(1);
    await expect(btn(page, 'Weihnachtsstern').locator('img')).toHaveAttribute(
      'src',
      /poinsettia_seed\.webp$/,
    );
    await expect(btn(page, 'Schneestern').locator('img')).toHaveAttribute(
      'src',
      /snowstar_seed\.webp$/,
    );
    expect(await overflow(page)).toEqual([]);
  });

  test('AT-126.2: Samenwahl mit fünf Samen passt; Weihnachtsstern einpflanzen @layout', async ({
    page,
  }) => {
    await seed(page);
    await completeRound(page);
    await btn(page, 'Zurück').click();
    const seedView = view(page, 'seed');
    await expect(seedView).toBeVisible();
    const tiles = seedView.locator('.seed__tile');
    await expect(tiles).toHaveCount(5);
    const vp = page.viewportSize()!;
    const boxes = await tiles.evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect),
    );
    for (const b of boxes) {
      expect(b.right).toBeLessThanOrEqual(vp.width + 0.5);
      expect(b.bottom).toBeLessThanOrEqual(vp.height + 0.5);
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(isPhone() ? 44 : 88);
    }
    // höchstens drei je Reihe
    const rows = new Map<number, number>();
    for (const b of boxes) rows.set(Math.round(b.top), (rows.get(Math.round(b.top)) ?? 0) + 1);
    expect(Math.max(...rows.values())).toBeLessThanOrEqual(3);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
    ).toBeLessThanOrEqual(0);

    await btn(page, 'Weihnachtsstern').click();
    await expect(seedView.locator('.seed__planted')).toHaveAttribute(
      'src',
      /poinsettia_planted\.webp$/,
    );
    expect(((await stored(page)).garden as Garden).plants).toEqual([plant('poinsettia', 1)]);
  });

  test('AT-126.3: Garten mit Weihnachtsstern und Schneestern; Regler „Blume“ reicht bis Schneestern', async ({
    page,
  }) => {
    await seed(page, {
      garden: { plants: [plant('poinsettia', 5), plant('snowstar', 3)], rounds: 1, need: 4 },
    });
    await page.goto('./');
    await btn(page, 'Mein Garten').click();
    const plants = view(page, 'garden').locator('.garden__plant');
    await expect(plants.nth(0)).toHaveAttribute('src', /poinsettia_bloom\.webp$/);
    await expect(plants.nth(1)).toHaveAttribute('src', /snowstar_plant\.webp$/);
    await btn(page, 'Zurück').click();

    await hold(page, '.app-header__icon');
    await openSection(page, 'Garten');
    const flower = page.getByRole('slider', { name: 'Blume', exact: true });
    await expect(flower).toHaveAttribute('max', '5');
    await expect(flower).toHaveValue('5');
    await expect(flower).toHaveAttribute('aria-valuetext', 'Schneestern');
  });

  test('AT-126.4: gespeicherte Auswahl mit drei Samen bleibt – neue sind aus und lassen sich einschalten', async ({
    page,
  }) => {
    await seed(page, { enabledFlowers: ['sunflower', 'peony', 'clematis'] });
    await openGarden(page);
    for (const name of NAMES.slice(0, 3))
      await expect(btn(page, name)).toHaveAttribute('aria-pressed', 'true');
    for (const name of NAMES.slice(3))
      await expect(btn(page, name)).toHaveAttribute('aria-pressed', 'false');
    await btn(page, 'Weihnachtsstern').click();
    expect((await stored(page)).enabledFlowers).toEqual([
      'sunflower',
      'peony',
      'clematis',
      'poinsettia',
    ]);
  });
});
