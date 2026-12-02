// B-132: Tutorials vorerst aus – die Runde beginnt gleich mit dem ersten Wort, auch bei neuen
// Kindern; im Elternbereich sind die Tutorial-Kacheln ausgegraut. Gespeichert bleibt alles, wie es
// war (später, mit B-116, gelten die Werte wieder).
import { expect, test } from './fixtures';
import {
  adminView,
  btn,
  listenView,
  openSection,
  prepare,
  roundView,
  section,
  stored,
} from './views';

test.use({ tutorials: false });

test.describe('B-132 Tutorials vorerst aus', () => {
  test('AT-132.2: neues Kind – die Lernrunde beginnt ohne Tutorial', async ({ page }) => {
    await prepare(page, { tutorial: true });
    await roundView(page);
    const round = page.locator('[data-view="round"]');
    await expect(round).not.toHaveAttribute('data-tutorial');
    await expect(page.locator('.tutorial-bubble')).toBeHidden();
    await expect(page.locator('.word-card')).toBeVisible();
    // nichts gespeichert, was das Tutorial später übergeht
    expect((await stored(page)).tutorialDone).toBe(false);
  });

  test('AT-132.2: ebenso die Hörrunde', async ({ page }) => {
    await prepare(page, { listenTutorial: true });
    await listenView(page);
    await expect(page.locator('[data-view="round"]')).not.toHaveAttribute('data-tutorial');
    await expect(page.locator('.tutorial-bubble')).toBeHidden();
  });

  test('AT-132.3: Elternbereich – Tutorial-Kacheln ausgegraut, nicht wählbar', async ({ page }) => {
    await prepare(page, { tutorial: true });
    await adminView(page);
    await expect(page.locator('.admin__card[data-section="begleiter"]')).toContainText(
      'Tutorials vorerst aus',
    );
    await openSection(page, 'Begleiter');
    const begleiter = section(page, 'Begleiter');
    for (const name of ['Tutorial sprechen', 'Tutorial hören']) {
      const tile = begleiter.getByRole('button', { name, exact: true });
      await expect(tile).toBeDisabled();
      await expect(tile).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(
      page.locator('.admin__setting:visible', { hasText: 'Tutorial' }).locator('.admin__hint'),
    ).toHaveText('Vorerst ausgeschaltet');
    await begleiter.getByRole('button', { name: 'Tutorial sprechen', exact: true }).click({
      force: true,
    });
    expect((await stored(page)).tutorialDone).toBe(false);
    await expect(btn(page, 'Mimi')).toBeEnabled(); // „Wach“ bleibt bedienbar
  });

  test('AT-132.6: Tipp auf eine Karte öffnet sie, auch wenn sie gerade neu aufgebaut wird', async ({
    page,
  }) => {
    await prepare(page, {});
    await adminView(page);
    for (const key of ['woerter', 'system']) {
      const card = page.locator(`.admin__card[data-section="${key}"]`);
      const text = card.locator('.admin__card-body > *').first();
      const box = (await text.boundingBox())!;
      // der Finger trifft den Text, nicht die Karte selbst
      const hit = await page.evaluate(
        ([x, y]) =>
          document.elementFromPoint(x, y)?.closest('.admin__card') !== null &&
          document.elementFromPoint(x, y)?.classList.contains('admin__card'),
        [box.x + box.width / 2, box.y + box.height / 2],
      );
      expect(hit, key).toBe(true);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      // wie renderCards(): der Inhalt der Karte wird ersetzt, während der Finger liegt
      await card.evaluate((c) => {
        const body = c.querySelector('.admin__card-body')!;
        body.replaceChildren(...[...body.childNodes].map((n) => n.cloneNode(true)));
      });
      await page.mouse.up();
      await expect(page.locator('.admin__section-title')).toBeVisible();
      await btn(page, 'Zurück').click();
    }
  });
});
