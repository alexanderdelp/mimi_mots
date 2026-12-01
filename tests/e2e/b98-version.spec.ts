import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { hold, lowContrast, openSection, overflow, prepare, settle } from './views';

// Version · Commit (7 Hexzeichen oder „unbekannt“) · Datum TT.MM.JJJJ – unabhängig vom echten Datum
const FORMAT = /^\d+\.\d+\.\d+ · ([0-9a-f]{7}|unbekannt) · \d{2}\.\d{2}\.\d{4}$/;

/** B-90: Version steht auf der Seite „Gerät“ (früher Reiter „Sonstiges“). */
async function openDevice(page: Page) {
  await page.goto('./');
  await hold(page, '.app-header__icon');
  await openSection(page, 'System');
  await settle(page);
}

test.describe('B-98 Version im Elternbereich', () => {
  test('AT-98.1: „Gerät“ zeigt Version · Commit · Datum, „Wörter“ nicht', async ({ page }) => {
    await prepare(page, {});
    await openDevice(page);
    await expect(page.getByText('Version', { exact: true })).toBeVisible();
    const label = page.locator('.admin__version-text'); // seit B-99 in einem Kopier-Button
    await expect(label).toHaveText(FORMAT);
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    expect(await label.textContent()).toMatch(
      new RegExp(`^${pkg.version.replace(/\./g, '\\.')} · `),
    );

    await openSection(page, 'Wörter');
    await expect(page.locator('.admin__version')).toBeHidden();
    await expect(page.getByText('Version', { exact: true })).toBeHidden();
  });

  test(
    'AT-98.3: Seite „Gerät“ mit Version passt, Kontrast ok',
    { tag: '@layout' },
    async ({ page }) => {
      await prepare(page, {});
      await openDevice(page);
      await expect(page.locator('.admin__version')).toBeVisible();
      expect(await overflow(page)).toEqual([]);
      expect(await lowContrast(page)).toEqual([]);
    },
  );
});
