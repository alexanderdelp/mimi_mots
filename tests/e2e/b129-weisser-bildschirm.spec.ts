// B-129: Weißer Bildschirm in der installierten App – startet die App nicht, erscheint ein
// Notausgang „Reparieren“: Service Worker abmelden, dessen Cache leeren, neu laden. Kinder und
// Lernstand (localStorage) bleiben erhalten.
import { expect, test } from './fixtures';
import { btn, prepare, stored } from './views';

// Der Service Worker würde das Skript nach dem ersten Laden selbst ausliefern – dann sähe die
// Umleitung unten nichts. Den Cache legt der Test selbst an.
test.use({ serviceWorkers: 'block' });

const MAIN_SCRIPT = /\/assets\/index-[^/]+\.js$/;

test.describe('B-129 Notausgang beim weißen Bildschirm', () => {
  test('AT-129.1: startet die App, erscheint kein „Reparieren“', async ({ page }) => {
    await prepare(page, {});
    await page.goto('./');
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-started', '');
    await page.clock.runFor(10_000);
    await expect(btn(page, 'Reparieren')).toHaveCount(0);
  });

  test('AT-129.2: startet sie nicht, hilft „Reparieren“ – Lernstand bleibt', async ({ page }) => {
    await prepare(page, {});
    await page.goto('./');
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    const before = await stored(page);
    await page.evaluate(async () => {
      const cache = await caches.open('workbox-precache-v2-test');
      await cache.put('/kaputt', new Response('alt'));
    });

    // das Hauptskript lädt nicht → weißer Bildschirm, nach 8 s der Notausgang
    await page.route(MAIN_SCRIPT, (route) => route.abort());
    await page.reload();
    await expect(page.locator('[data-view]')).toHaveCount(0);
    await expect(btn(page, 'Reparieren')).toHaveCount(0);
    await page.clock.runFor(8_100);
    const repair = btn(page, 'Reparieren');
    await expect(repair).toBeVisible();
    await expect(page.getByText('Mimi & Mots startet nicht.')).toBeVisible();
    // darunter klein die ersten Fehlermeldungen (letzte Zeile des Notausgangs)
    await expect(page.locator('#rescue p').last()).toContainText('index-');
    const box = (await repair.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(88);

    // Reparieren: Cache leer, neu geladen, die App startet mit demselben Kind und Lernstand
    await page.unroute(MAIN_SCRIPT);
    const reloaded = page.waitForEvent('load');
    await repair.click();
    await reloaded;
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    await expect(btn(page, 'Reparieren')).toHaveCount(0);
    expect(await page.evaluate(() => caches.keys())).not.toContain('workbox-precache-v2-test');
    expect(await stored(page)).toEqual(before);
  });
});
