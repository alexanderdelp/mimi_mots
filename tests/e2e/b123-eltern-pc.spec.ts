// B-123: Elternbereich am PC – dieselbe App, mit Maus Seitenleiste statt Karten, Wörter als
// Tabelle, direkt über /eltern, Tastatur. Auf dem iPad (Touch) bleibt alles wie bisher.
import { expect, test, type Page } from './fixtures';
import { CODE, EMAIL, fakeNeon } from './neon';
import {
  adminView,
  btn,
  lowContrast,
  prepare,
  section,
  storedAll,
  storeOnce,
  type AdminSection,
} from './views';

const T_OLD = '2026-10-01T08:00:00.000Z';
const ID_B = '00000000-0000-4000-8000-000000000002';
const admin = (page: Page) => page.locator('[data-view="admin"]');
const nav = (page: Page) => page.getByRole('navigation', { name: 'Bereiche' });
const navTo = (page: Page, title: AdminSection) =>
  nav(page).getByRole('button', { name: title, exact: true }).click();
const row = (page: Page, id: string) => page.locator(`.admin__table-row[data-word-id="${id}"]`);
const level = (page: Page, id: string) => row(page, id).getByRole('combobox');

/** Lernstand: Französisch, Sprechen – Katze Stufe 2, Hund Stufe 0. */
async function seedProgress(page: Page) {
  await storeOnce(page, {
    settings: { companion: 'mimi', language: 'fr', mode: 'speak' },
    progress: {
      en: {},
      fr: {
        katze: { box: 2, seen: 3, lastSeenAt: T_OLD },
        hund: { box: 0, seen: 1, lastSeenAt: T_OLD },
      },
      ja: {},
    },
  });
}

/** PC: Maus statt Touch (Hover, feiner Zeiger) – so erkennt die App den PC. */
const PC = { hasTouch: false, isMobile: false } as const;

test.describe('B-123 Elternbereich am PC', () => {
  test('AT-123.1: /eltern öffnet den Elternbereich direkt, Verlassen führt zu /', async ({
    page,
    context,
  }) => {
    await prepare(page, {});
    await page.goto('./eltern');
    await expect(admin(page)).toBeVisible();
    await expect(page.locator('.admin__overview')).toBeVisible(); // iPad: Übersicht wie bisher
    await btn(page, 'Zurück').click();
    await expect(page.locator('[data-view="start"]')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');

    // offline: der Service Worker liefert /eltern aus
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.goto('./eltern');
    await expect(admin(page)).toBeVisible();
  });

  test.describe('neues Gerät', () => {
    test.use({ childName: null, ...PC });

    test('AT-123.2: /eltern ohne Daten zeigt die Anmeldung; danach die Kinder aus der Datenbank', async ({
      page,
    }) => {
      await fakeNeon(page, {
        children: [
          {
            id: ID_B,
            name: 'Max',
            data: { roundMin: 8, settings: { companion: 'mots', language: 'fr', mode: 'speak' } },
            created_at: T_OLD,
            changed_at: T_OLD,
            deleted_at: null,
          },
        ],
      });
      await prepare(page);
      await page.goto('./eltern');
      await expect(section(page, 'System')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Wie heißt du?' })).toHaveCount(0);
      await page.getByRole('textbox', { name: 'Mail-Adresse' }).fill(EMAIL);
      await btn(page, 'Code schicken').click();
      await page.getByRole('textbox', { name: 'Code aus der Mail' }).fill(CODE);
      await page.keyboard.press('Enter'); // AT-123.6: Enter bestätigt
      await expect(page.locator('.admin__sync-message')).toHaveText(/^Gesichert/);
      const saved = await storedAll(page);
      expect(saved.children.map((c: { name: string | null }) => c.name)).toEqual(['Max']);
      await expect(nav(page).locator('.admin__kid')).toHaveText(['Max']);
    });
  });

  test.describe('mit Maus', () => {
    test.use({ ...PC, viewport: { width: 1280, height: 800 } });

    test('AT-123.3: Seitenleiste mit Kindern und Bereichen, ein Klick wechselt', async ({
      page,
    }) => {
      await prepare(page, {});
      await page.goto('./eltern');
      await expect(admin(page)).toHaveAttribute('data-layout', 'desk');
      await expect(page.locator('.admin__overview')).toHaveCount(0);
      const titles = ['Wörter', 'Lernrunde', 'Begleiter', 'Garten', 'Kinder', 'System'] as const;
      await expect(nav(page).locator('.admin__nav-title')).toHaveText([...titles]);
      await expect(section(page, 'Wörter')).toBeVisible();
      for (const title of titles) {
        await navTo(page, title);
        await expect(section(page, title)).toBeVisible();
        await expect(nav(page).getByRole('button', { name: title, exact: true })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await expect(page.locator('.admin__section-title')).toHaveText(title);
      }
      // kein Zurück-Pfeil: das Haus verlässt den Elternbereich
      await btn(page, 'Zurück').click();
      await expect(page.locator('[data-view="start"]')).toBeVisible();
    });

    test('AT-123.4: Wörter als Tabelle, Stufe ändern gilt sofort', async ({ page }) => {
      await prepare(page);
      await seedProgress(page);
      await page.goto('./eltern');
      await btn(page, 'Tabelle').click(); // Standard ist „Verschieben“ (AT-123.9)
      await expect(page.locator('.admin__table')).toBeVisible();
      await expect(page.locator('.admin__levels')).toBeHidden();
      await expect(page.locator('.admin__table th')).toHaveText([
        '',
        'Bild',
        'Deutsch',
        'Französisch',
        'Stufe',
        'Gesehen',
        'An',
      ]);
      await expect(row(page, 'katze')).toContainText('Katze');
      await expect(row(page, 'katze')).toContainText('chat');
      await expect(level(page, 'katze')).toHaveValue('2');
      await expect(row(page, 'katze').locator('.admin__table-col-num')).toHaveText('3');
      await expect(level(page, 'hund')).toHaveValue('0');
      await expect(level(page, 'pferd')).toHaveValue('neu');

      await level(page, 'pferd').selectOption('3');
      await level(page, 'katze').selectOption('neu');
      const fr = (await storedAll(page)).children[0].progress.fr;
      expect(fr.pferd.box).toBe(3);
      expect(fr.katze).toBeUndefined();

      // Hören hat eigenen Lernstand
      await btn(page, 'Hören').click();
      await expect(level(page, 'pferd')).toHaveValue('neu');
    });

    test('AT-123.5: Suche, mehrere markieren, gemeinsam verschieben und ausschalten', async ({
      page,
    }) => {
      await prepare(page, {});
      await page.goto('./eltern');
      await btn(page, 'Tabelle').click();
      const search = page.getByRole('searchbox', { name: 'Wörter suchen' });
      await search.fill('ch');
      const visible = page.locator('.admin__table-row:visible');
      const found = await visible.evaluateAll((rows) =>
        rows.map((r) => ({ id: r.dataset.wordId!, text: r.textContent ?? '' })),
      );
      const ids = found.map((r) => r.id);
      expect(ids.length).toBeGreaterThan(1);
      expect(ids.length).toBeLessThan(await page.locator('.admin__table-row').count());
      for (const { id, text } of found) expect(`${id} ${text}`.toLowerCase(), id).toContain('ch');
      await page.getByRole('checkbox', { name: 'Alle markieren' }).check();
      await expect(page.locator('.admin__table-count')).toHaveText(`${ids.length} markiert`);

      await search.fill('');
      await page
        .getByRole('combobox', { name: 'Stufe für die markierten Wörter' })
        .selectOption('1');
      await btn(page, 'In Stufe legen').click();
      const child = (await storedAll(page)).children[0];
      for (const id of ids) expect(child.progress.fr[id]?.box, id).toBe(1);
      expect(Object.keys(child.progress.fr)).toHaveLength(ids.length);

      await btn(page, 'Ausschalten').click();
      const off = (await storedAll(page)).children[0].disabledWords.fr;
      expect([...off].sort()).toEqual([...ids].sort());
      for (const id of ids) await expect(row(page, id)).toHaveAttribute('data-off', 'true');
      await btn(page, 'Einschalten').click();
      expect((await storedAll(page)).children[0].disabledWords.fr).toEqual([]);
    });

    test('AT-123.6: Tastatur – Enter bestätigt, Esc bricht ab, Fokus sichtbar', async ({
      page,
    }) => {
      await prepare(page);
      await seedProgress(page);
      await page.goto('./eltern');
      await btn(page, 'Lernstand zurücksetzen').click();
      await expect(btn(page, 'Ja, zurücksetzen')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(btn(page, 'Ja, zurücksetzen')).toHaveCount(0);
      await btn(page, 'Lernstand zurücksetzen').click();
      await page.keyboard.press('Enter');
      expect((await storedAll(page)).children[0].progress.fr).toEqual({});

      // Kind anlegen mit Enter, umbenennen abbrechen mit Esc
      await navTo(page, 'Kinder');
      await page.getByRole('textbox', { name: 'Name des neuen Kinds' }).fill('Max');
      await page.keyboard.press('Enter');
      await expect(page.locator('.admin__child')).toHaveCount(2);
      await page
        .locator('.admin__child')
        .filter({ hasText: 'Max' })
        .getByRole('button', {
          name: 'Umbenennen',
        })
        .click();
      await page.keyboard.press('Escape');
      await expect(page.locator('.admin__rename')).toHaveCount(0);

      // Tab führt vom letzten Bereich der Seitenleiste (seit B-127 „System“) in den Inhalt, der
      // Fokus ist sichtbar
      await navTo(page, 'System');
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        return {
          inContent: !!el.closest('.admin__content'),
          style: getComputedStyle(el).outlineStyle,
        };
      });
      expect(focus.inContent).toBe(true);
      expect(focus.style).toBe('solid');
    });
  });

  test.describe('Verschieben am PC', () => {
    test.use({ ...PC, viewport: { width: 1280, height: 800 } });

    test('AT-123.9: Ansicht „Verschieben“ (Standard) – alle Wörter als Bild, mit der Maus in eine Stufe ziehen', async ({
      page,
    }) => {
      await prepare(page);
      await seedProgress(page);
      await page.goto('./eltern');
      // „Verschieben“ steht vorn und ist Standard
      await expect(page.locator('.admin__word-views').getByRole('button')).toHaveText([
        'Verschieben',
        'Tabelle',
      ]);
      await expect(btn(page, 'Verschieben')).toHaveAttribute('aria-pressed', 'true');
      await expect(btn(page, 'Tabelle')).toHaveAttribute('aria-pressed', 'false');
      await expect(page.locator('.admin__table')).toBeHidden();
      await expect(page.locator('.admin__level')).toHaveCount(6);
      const words = page.locator('.admin__word');
      expect(await words.count()).toBe(await page.locator('.admin__table-row').count());
      await expect(page.locator('.admin__level[data-level="2"] .admin__word')).toHaveAttribute(
        'data-word-id',
        'katze',
      );
      // Wort mit der Maus in Stufe 3 ziehen
      const center = async (selector: string) => {
        const box = (await page.locator(selector).first().boundingBox())!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const from = await center('.admin__word[data-word-id="pferd"]');
      const to = await center('.admin__level[data-level="3"] .admin__words');
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
      await expect(
        page.locator('.admin__level[data-level="3"] .admin__word[data-word-id="pferd"]'),
      ).toHaveCount(1);
      expect((await storedAll(page)).children[0].progress.fr.pferd.box).toBe(3);
      // zurück zur Tabelle: dort steht dieselbe Stufe
      await btn(page, 'Tabelle').click();
      await expect(level(page, 'pferd')).toHaveValue('3');
    });

    test('AT-123.10: Flaggen bleiben in ihrem Rahmen @layout', async ({ page }) => {
      await prepare(page, {});
      await page.goto('./eltern');
      const fits = await page.locator('.admin__languages .choice-tile').evaluateAll((tiles) =>
        tiles.map((tile) => {
          const t = tile.getBoundingClientRect();
          const f = tile.querySelector('img')!.getBoundingClientRect();
          return f.left >= t.left && f.right <= t.right && f.top >= t.top && f.bottom <= t.bottom;
        }),
      );
      expect(fits).toEqual([true, true, true]);
    });
  });

  test('AT-123.7: iPad unverändert – Übersicht mit Karten, kein Hochformat-Hinweis am PC', async ({
    page,
    browser,
  }) => {
    await prepare(page, {});
    await adminView(page);
    await expect(admin(page)).not.toHaveAttribute('data-layout', 'desk');
    await expect(page.locator('.admin__card')).toHaveCount(6);
    await expect(page.getByRole('navigation', { name: 'Bereiche' })).toHaveCount(0);

    // PC im Hochformat-Fenster: kein Dreh-Hinweis im Elternbereich
    const pc = await browser.newContext({ ...PC, viewport: { width: 700, height: 900 } });
    const tab = await pc.newPage();
    await tab.goto(new URL('eltern', page.url()).href);
    await expect(tab.locator('[data-view="admin"]')).toBeVisible();
    await expect(tab.locator('.portrait-overlay')).toBeHidden();
    await pc.close();
  });

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    test.describe(`${viewport.width} × ${viewport.height}`, () => {
      test.use({ ...PC, viewport });

      test(`AT-123.8: PC-Layout ohne waagrechtes Scrollen (${viewport.width})`, async ({
        page,
      }) => {
        await prepare(page);
        await seedProgress(page);
        await page.goto('./eltern');
        for (const title of [
          'Wörter',
          'Lernrunde',
          'Begleiter',
          'Garten',
          'Kinder',
          'System',
        ] as const) {
          await navTo(page, title);
          await expect(section(page, title)).toBeVisible();
          const sizes = await page.evaluate(() => ({
            page: document.documentElement.scrollWidth,
            content: document.querySelector('.admin__content')!.scrollWidth,
            contentBox: document.querySelector('.admin__content')!.clientWidth,
            width: innerWidth,
          }));
          expect(sizes.page, title).toBeLessThanOrEqual(sizes.width);
          expect(sizes.content, title).toBeLessThanOrEqual(sizes.contentBox);
          await expect(nav(page)).toBeInViewport();
          expect(await lowContrast(page, '[data-view="admin"]'), title).toEqual([]);
        }
      });
    });
  }
});
