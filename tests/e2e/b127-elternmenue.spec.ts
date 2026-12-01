// B-127: Elternbereich neu geordnet – Wörter, Runde, Begleiter, Garten, Kinder, System; „Gerät“
// heißt jetzt „System“, die Zeile „Sichern“ darauf „Account“.
import { expect, test, type Page } from './fixtures';
import { fakeNeon } from './neon';
import { adminView, openSection, prepare, section } from './views';

const ORDER = ['Wörter', 'Lernrunde', 'Begleiter', 'Garten', 'Kinder', 'System'];
const nav = (page: Page) => page.getByRole('navigation', { name: 'Bereiche' });

test.describe('B-127 Reihenfolge im Elternbereich', () => {
  test('AT-127.1: Karten der Übersicht in der neuen Reihenfolge, „Gerät“ heißt „System“', async ({
    page,
  }) => {
    await prepare(page, {});
    await adminView(page);
    await expect(page.locator('.admin__card-title')).toHaveText(ORDER);
    await expect(page.getByText('Gerät', { exact: true })).toHaveCount(0);
  });

  test.describe('am PC', () => {
    test.use({ hasTouch: false, isMobile: false });

    test('AT-127.2: Seitenleiste in derselben Reihenfolge', async ({ page }) => {
      await prepare(page, {});
      await page.goto('./eltern');
      await expect(nav(page).locator('.admin__nav-title')).toHaveText(ORDER);
    });
  });

  test('AT-127.3: Seite „System“ mit Zeile „Account“, Karte zeigt „Account: aus“', async ({
    page,
  }) => {
    await fakeNeon(page);
    await prepare(page, {});
    await adminView(page);
    await expect(page.locator('.admin__card[data-section="system"]')).toContainText('Account: aus');
    await openSection(page, 'System');
    const system = section(page, 'System');
    await expect(page.locator('.admin__section-title')).toHaveText('System');
    await expect(system.locator('.admin__title', { hasText: 'Account' })).toBeVisible();
    await expect(system.getByText('Sichern', { exact: true })).toHaveCount(0);
  });
});
