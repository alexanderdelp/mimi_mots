// B-121: Im Dezember tragen Mimi und Mots eine Weihnachtsmütze (Bilder aus npm run hats).
import { expect, test, type Page } from './fixtures';
import {
  btn,
  childStore,
  endView,
  hold,
  listenRevealedView,
  overflow,
  prepare,
  revealedView,
  roundView,
  settle,
  startView,
  storeOnce,
  welcomeView,
} from './views';

const DECEMBER = new Date(2026, 11, 10, 10, 0);
const XMAS = /\/avatars\/xmas\/(cat|pony|both)_[a-z_]+\.webp$/;
const PLAIN = /\/avatars\/(cat|pony|both)_[a-z_]+\.png$/;

// hier zählt das Datum (page.clock), nicht die Vorgabe der Fixture
test.use({ xmas: null });

/** Uhr und Stand wie in den anderen Tests, dann auf ein Datum gestellt. */
async function at(page: Page, when: Date, seed: Parameters<typeof prepare>[1] = {}) {
  await prepare(page, seed);
  await page.clock.setSystemTime(when);
}

/** Stand mit schlafenden Begleitern – „seit“ heute, damit sie noch schlafen. */
async function asleep(page: Page, sleeping: string[]) {
  await prepare(page);
  await page.clock.setSystemTime(DECEMBER);
  await storeOnce(
    page,
    childStore({
      settings: { companion: 'mimi', language: 'fr', mode: 'speak' },
      progress: { en: {}, fr: {}, ja: {} },
      enabledLanguages: ['en', 'fr', 'ja'],
      rest: { sleeping, since: '2026-12-10' },
    }),
  );
}

/** Adressen aller Begleiterbilder, die gerade zu sehen sind. */
const avatarSources = (page: Page) =>
  page
    .locator('img[src*="avatars/"]')
    .evaluateAll((imgs) =>
      imgs
        .filter((i) => (i as HTMLElement).offsetParent !== null || i.closest('.portrait-overlay'))
        .map((i) => (i as HTMLImageElement).src),
    );

async function expectAll(page: Page, pattern: RegExp, min = 1) {
  await expect.poll(async () => (await avatarSources(page)).length).toBeGreaterThanOrEqual(min);
  for (const src of await avatarSources(page)) expect(src).toMatch(pattern);
}

test.describe('B-121 Weihnachtsmützen im Dezember', () => {
  test('AT-121.1: im Dezember überall mit Mütze, auch nach Posenwechsel', async ({ page }) => {
    await at(page, DECEMBER, { greeting: true });
    await welcomeView(page);
    await expectAll(page, XMAS);
    await btn(page, 'Weiter').click();
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    await expectAll(page, XMAS, 2);

    await btn(page, 'Französisch').click();
    await btn(page, 'Los geht’s').click();
    await expect(page.locator('[data-view="round"]')).toBeVisible();
    await expectAll(page, XMAS);
    const before = (await avatarSources(page))[0];
    await btn(page, 'Auf Französisch anhören').click();
    await btn(page, 'Wusste ich').click();
    await page.clock.runFor(300);
    await expectAll(page, XMAS);
    expect((await avatarSources(page)).length).toBeGreaterThan(0);
    expect(before).toMatch(XMAS);

    await hold(page, '.close-button');
    await expect(page.locator('[data-view="end"]')).toBeVisible();
    await expectAll(page, XMAS);
  });

  test('AT-121.1: Hörrunde mit Mütze', async ({ page }) => {
    await at(page, DECEMBER);
    await listenRevealedView(page);
    await expectAll(page, XMAS);
  });

  test('AT-121.1: Samenwahl mit Mütze', async ({ page }) => {
    await at(page, DECEMBER);
    await roundView(page);
    await page.clock.fastForward(5 * 60_000 + 1000);
    await page.clock.runFor(300);
    await btn(page, 'Auf Französisch anhören').click();
    await btn(page, 'Wusste ich').click();
    await expect(page.locator('[data-view="end"]')).toBeVisible();
    await btn(page, 'Zurück').click();
    await expect(page.locator('[data-view="seed"]')).toBeVisible();
    await expectAll(page, XMAS);
  });

  for (const [name, when] of [
    ['29. November', new Date(2026, 10, 29, 10, 0)],
    ['1. Januar', new Date(2027, 0, 1, 10, 0)],
  ] as const) {
    test(`AT-121.2: am ${name} ohne Mütze`, async ({ page }) => {
      await at(page, when);
      await startView(page);
      await expectAll(page, PLAIN, 2);
      await revealedView(page);
      await expectAll(page, PLAIN);
      await page.goto('./');
      await endView(page);
      await expectAll(page, PLAIN);
    });
  }

  test('AT-121.3: schlafend, Schlafseite und Radschlag mit Mütze', async ({ page }) => {
    await asleep(page, ['mots']);
    await startView(page);
    await expect(page.locator('.start__avatar--sleeping')).toHaveAttribute('src', XMAS);
    await expectAll(page, XMAS, 2);

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.locator('.portrait-overlay')).toBeVisible();
    await expect(page.locator('.portrait-overlay img').first()).toHaveAttribute('src', XMAS);
  });

  test('AT-121.3: Schlafseite (beide schlafen) mit Mütze', async ({ page }) => {
    await asleep(page, ['mimi', 'mots']);
    await page.goto('./');
    await expect(page.locator('[data-view="sleep"]')).toBeVisible();
    await expectAll(page, XMAS);
  });

  test('AT-121.4: alle Mützenbilder laden und liegen im Precache', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() => navigator.serviceWorker.ready);
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys())
        for (const req of await (await caches.open(name)).keys()) urls.push(req.url);
      return urls.filter((u) => u.includes('/avatars/xmas/'));
    });
    expect(cached.length).toBe(13);
    for (const url of cached) {
      const res = await page.request.get(url.split('?')[0]);
      expect(res.status(), url).toBe(200);
      expect(res.headers()['content-type']).toContain('image/webp');
    }
    // offline im Dezember: Startseite mit Mütze aus dem Cache
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.clock.install({ time: DECEMBER });
    await page.reload();
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    await expectAll(page, XMAS, 2);
    for (const ok of await page
      .locator('.start__avatar')
      .evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).naturalWidth > 0)))
      expect(ok).toBe(true);
  });

  test('AT-121.5: Startseite mit Mütze passt', { tag: '@layout' }, async ({ page }) => {
    await at(page, DECEMBER);
    await startView(page);
    await settle(page);
    await expectAll(page, XMAS, 2);
    expect(await overflow(page)).toEqual([]);
  });
});
