// B-135: Nach dem Halten des Icons ging auf dem iPad der erste Tipp auf eine Karte verloren. iOS
// beginnt nach etwa 0,5 s eine eigene Geste für langes Drücken; das gehaltene Element fängt deshalb
// schon touchstart ab. Die Geste selbst gibt es nur auf iOS – hier wird geprüft, dass touchstart
// abgefangen ist und der erste Tipp nach dem Öffnen die Karte öffnet.
import { expect, test, type Locator, type Page } from './fixtures';
import { adminView, prepare, roundView } from './views';

const view = (page: Page, name: string) => page.locator(`[data-view="${name}"]`);

/** Schickt ein abbrechbares touchstart an das Element; true, wenn es abgefangen wurde. */
const touchPrevented = (target: Locator) =>
  target.evaluate((el) => {
    const event = new Event('touchstart', { bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });

test.describe('B-135 erster Tipp nach dem Öffnen des Elternbereichs', () => {
  const cases: { name: string; seed: { sleeping?: string[]; greeting?: boolean } }[] = [
    { name: 'start', seed: {} },
    { name: 'sleep', seed: { sleeping: ['mimi', 'mots'] } },
    { name: 'welcome', seed: { greeting: true } },
  ];
  for (const { name, seed } of cases) {
    test(`AT-135.1: ${name} – das Icon fängt touchstart ab`, async ({ page }) => {
      await prepare(page, seed);
      await page.goto('./');
      await expect(view(page, name)).toBeVisible();
      expect(await touchPrevented(view(page, name).locator('.app-header__icon'))).toBe(true);
    });
  }

  test('AT-135.1: [×] in der Lernrunde fängt touchstart ab', async ({ page }) => {
    await prepare(page, {});
    await roundView(page);
    expect(await touchPrevented(page.locator('.close-button'))).toBe(true);
  });

  for (const key of ['woerter', 'system']) {
    test(`AT-135.2: erster Tipp nach dem Öffnen öffnet die Karte (${key})`, async ({ page }) => {
      await prepare(page, {});
      await adminView(page);
      await page.locator(`.admin__card[data-section="${key}"]`).click();
      await expect(page.locator('.admin__section-title')).toBeVisible();
      await expect(view(page, 'admin')).toHaveAttribute('data-section', key);
    });
  }
});
