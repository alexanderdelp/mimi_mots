// Skill pwa (Repo grundlagen): Offline-Start, Notausgang und Update-Hinweis im Build. Anmeldung und
// Updates kommen aus der Vorlage src/pwa-update.ts, der Hinweis aus src/update-hinweis.ts – in
// mimi_mots nur im Elternbereich, nie für das Kind.
import { expect, test, type Page } from './fixtures';
import { btn, hold, leaveAdmin, openSection, prepare } from './views';

const MAIN_SCRIPT = /\/assets\/index-[^/]+\.js$/;

/** Fehler in der Konsole und nicht abgefangene Fehler der Seite. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test.describe('Skill pwa', () => {
  test('startet nach dem ersten Laden auch offline, ohne Fehler und ohne „Reparieren“', async ({
    page,
    context,
  }) => {
    test.slow(); // lädt den ganzen Precache
    const errors = collectErrors(page);
    await page.goto('./');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // erst jetzt bedient der Service Worker die Seite
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-started', '');
    await expect(page.locator('#rescue')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test.describe('Notausgang', () => {
    // Der Service Worker würde das Skript sonst selbst ausliefern
    test.use({ serviceWorkers: 'block' });

    test('erscheint, wenn die App nicht startet, und verschwindet, wenn sie doch noch startet', async ({
      page,
    }) => {
      await prepare(page, {});
      let release!: () => void;
      const late = new Promise<void>((resolve) => (release = resolve));
      await page.route(MAIN_SCRIPT, async (route) => {
        await late; // Hauptskript lädt sehr langsam (altes iPad, schlechtes Netz)
        await route.continue();
      });
      await page.goto('./', { waitUntil: 'commit' });
      await page.clock.runFor(8_100);
      await expect(page.getByRole('alert')).toContainText('Mimi & Mots startet nicht.');
      await expect(btn(page, 'Reparieren')).toBeVisible();

      release();
      await expect(page.locator('[data-view="start"]')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-started', '');
      await expect(page.locator('#rescue')).toHaveCount(0);
    });
  });

  test('Hinweis „Neue Version verfügbar“ nur im Elternbereich, aktualisiert auf Tippen', async ({
    page,
  }) => {
    // Service Worker als Attrappe: Beim Suchen nach Updates findet sich eine wartende Version. Die
    // echte Anmeldung bleibt hängen, damit die App die Attrappe nimmt.
    await page.addInitScript(() => {
      const w = window as unknown as { __posted: unknown[]; __change: () => void };
      w.__posted = [];
      const listeners: (() => void)[] = [];
      const waiting = {
        state: 'installed',
        postMessage: (m: unknown) => w.__posted.push(m),
        addEventListener: () => undefined,
      };
      const reg = {
        active: {},
        installing: null,
        waiting: null as unknown,
        addEventListener: () => undefined,
        update: () => {
          reg.waiting = waiting;
          return Promise.resolve();
        },
      };
      const sw = navigator.serviceWorker;
      sw.register = () => new Promise(() => undefined);
      sw.getRegistration = () => Promise.resolve(reg as unknown as ServiceWorkerRegistration);
      const add = sw.addEventListener.bind(sw);
      sw.addEventListener = ((type: string, fn: () => void, opts?: unknown) => {
        if (type === 'controllerchange') listeners.push(fn);
        else add(type, fn, opts as AddEventListenerOptions);
      }) as typeof sw.addEventListener;
      w.__change = () => listeners.forEach((fn) => fn());
    });
    await prepare(page, {});
    const hint = page.locator('.update');

    // für das Kind nichts; der Elternbereich sucht beim Öffnen nach Updates (B-128) → der Hinweis
    await page.goto('./');
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    await expect(hint).toHaveCount(0);
    await hold(page, '.app-header__icon');
    await expect(hint).toContainText('Neue Version verfügbar');
    await expect(hint).toContainText('Deine Daten bleiben erhalten.');
    await openSection(page, 'System');
    await expect(hint).toBeVisible();

    // für das Kind nie – zurück im Elternbereich gleich wieder (ohne neu zu laden)
    await leaveAdmin(page);
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    await expect(hint).toHaveCount(0);
    await hold(page, '.app-header__icon');
    await expect(hint).toBeVisible();
    const button = hint.getByRole('button', { name: 'Jetzt aktualisieren' });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await button.click();
    await expect(hint).toContainText('Wird aktualisiert …');
    await expect
      .poll(() => page.evaluate(() => (window as never)['__posted']))
      .toEqual([{ type: 'SKIP_WAITING' }]);
    // die neue Version übernimmt → die App lädt neu
    const reloaded = page.waitForEvent('load');
    await page.evaluate(() => (window as unknown as { __change: () => void }).__change());
    await reloaded;
    await expect(page.locator('[data-view]').first()).toBeVisible();
  });
});
