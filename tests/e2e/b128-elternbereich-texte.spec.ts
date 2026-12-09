// B-128: Elternbereich – kürzere Texte, „Wach“ statt „Schlafen“, Seite „System“ in der
// Reihenfolge Account, Installation, Version; bei „Installation“ ein Knopf „Aktualisieren“.
import { expect, test, type Page } from './fixtures';
import { adminView, btn, openSection, prepare, section, stored } from './views';

const row = (page: Page, title: string) =>
  page.locator('.admin__setting:visible').filter({
    has: page.locator('.admin__title', { hasText: new RegExp(`^${title}$`) }),
  });
const hint = (page: Page, title: string) => row(page, title).locator('.admin__hint');

test.describe('B-128 Elternbereich', () => {
  test('AT-128.1: Garten – „Blumentyp“ und „Stufe“ ohne Erklärung, „Fortschritt“ mit Runden', async ({
    page,
  }) => {
    await prepare(page, {});
    await adminView(page);
    await openSection(page, 'Garten');
    await expect(row(page, 'Blumentyp')).toHaveCount(1);
    await expect(hint(page, 'Blumentyp')).toHaveCount(0);
    await expect(row(page, 'Stufe')).toHaveCount(1);
    await expect(hint(page, 'Stufe')).toHaveCount(0);
    await expect(hint(page, 'Fortschritt')).toHaveText('Runden bis zur nächsten Stufe');
    await expect(row(page, 'Blume')).toHaveCount(0);
  });

  test('AT-128.2: Begleiter – „Wach“ markiert wache Tiere, Tutorial mit kurzem Hinweis', async ({
    page,
  }) => {
    await prepare(page, { sleeping: ['mots'] });
    await adminView(page);
    await openSection(page, 'Begleiter');
    await expect(row(page, 'Schlafen')).toHaveCount(0);
    await expect(hint(page, 'Wach')).toHaveCount(0);
    const wake = section(page, 'Begleiter');
    await expect(wake.getByRole('button', { name: 'Mimi' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(wake.getByRole('button', { name: 'Mots' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // Tipp auf Mimi: schläft jetzt (nicht mehr markiert); Tipp auf Mots: wach
    await wake.getByRole('button', { name: 'Mimi' }).click();
    await wake.getByRole('button', { name: 'Mots' }).click();
    await expect(wake.getByRole('button', { name: 'Mimi' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(wake.getByRole('button', { name: 'Mots' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect.poll(async () => (await stored(page)).rest.sleeping).toEqual(['mimi']);
    await expect(hint(page, 'Tutorial')).toHaveText('Markiert = kommt beim nächsten Mal');
  });

  test('AT-128.3: System – Account, Installation, Version; „Offline“ gibt es nicht mehr', async ({
    page,
  }) => {
    await prepare(page, {});
    await adminView(page);
    await expect(page.locator('.admin__card[data-section="system"]')).toContainText(
      /Installation: \S+/,
    );
    await openSection(page, 'System');
    await expect(section(page, 'System').locator('.admin__setting .admin__title')).toHaveText([
      'Account',
      'Installation',
      'Version',
    ]);
    await expect(page.getByText('Offline', { exact: true })).toHaveCount(0);
  });

  test('AT-128.4: wartet eine neue Version, aktualisiert „Aktualisieren“ die App', async ({
    page,
  }) => {
    // Service Worker als Attrappe: erst ohne, dann mit wartender Version. Die echte Anmeldung
    // (pwa-update.ts) bleibt hängen, damit die App die Attrappe nimmt.
    await page.addInitScript(() => {
      const w = window as unknown as {
        __posted: unknown[];
        __updates: number;
        __waiting: boolean;
        __change: () => void;
      };
      w.__posted = [];
      w.__updates = 0;
      w.__waiting = false;
      const listeners: (() => void)[] = [];
      const waiting = {
        state: 'installed',
        postMessage: (m: unknown) => w.__posted.push(m),
        addEventListener: () => undefined,
      };
      const sw = navigator.serviceWorker;
      sw.register = () => new Promise(() => undefined);
      const reg = {
        addEventListener: () => undefined,
        get active() {
          return {};
        },
        get waiting() {
          return w.__waiting ? waiting : null;
        },
        installing: null,
        update: () => {
          w.__updates++;
          return Promise.resolve();
        },
      };
      sw.getRegistration = () => Promise.resolve(reg as unknown as ServiceWorkerRegistration);
      const add = sw.addEventListener.bind(sw);
      sw.addEventListener = ((type: string, fn: () => void, opts?: unknown) => {
        if (type === 'controllerchange') listeners.push(fn);
        else add(type, fn, opts as AddEventListenerOptions);
      }) as typeof sw.addEventListener;
      w.__change = () => listeners.forEach((fn) => fn());
    });
    await prepare(page, {});
    await adminView(page);
    await openSection(page, 'System');
    const update = btn(page, 'Aktualisieren');
    await expect.poll(() => page.evaluate(() => (window as never)['__updates'])).toBe(1);
    await expect(update).toHaveCount(0);
    await page.evaluate(() => ((window as unknown as { __waiting: boolean }).__waiting = true));
    await page.clock.runFor(1100); // die Zeile liest den Zustand jede Sekunde neu
    await expect(update).toBeVisible();
    await expect(page.locator('.admin__offline-text')).toContainText('Update wartet');
    await update.click();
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
