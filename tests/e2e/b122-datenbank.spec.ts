import { expect, test, CHILD_ID, type Page } from './fixtures';
import { BLOCKED, CODE, EMAIL, SYNC_KEY, WRONG, fakeNeon, signedIn } from './neon';
import {
  adminView,
  btn,
  hold,
  leaveAdmin,
  openSection,
  prepare,
  roundView,
  section,
  storedAll,
  storeOnce,
} from './views';

const ID_B = '00000000-0000-4000-8000-000000000002';
const T_OLD = '2026-10-01T08:00:00.000Z';
const T_NEW = '2026-10-29T09:00:00.000Z';

const device = (page: Page) => section(page, 'System');
const mail = (page: Page) => page.getByRole('textbox', { name: 'Mail-Adresse' });
const code = (page: Page) => page.getByRole('textbox', { name: 'Code aus der Mail' });
const message = (page: Page) => page.locator('.admin__sync-message');
const deviceCard = (page: Page) => page.locator('.admin__card[data-section="system"]');

async function openDevice(page: Page) {
  await adminView(page);
  await openSection(page, 'System');
}

async function signIn(page: Page) {
  await mail(page).fill(EMAIL);
  await btn(page, 'Code schicken').click();
  await expect(code(page)).toBeVisible();
  await code(page).fill(CODE);
  await btn(page, 'Anmelden').click();
  await expect(device(page).getByText(`Angemeldet als ${EMAIL}`)).toBeVisible();
}

const syncData = (page: Page) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), SYNC_KEY);

test.describe('B-122 Lernstand in der Datenbank', () => {
  test('AT-122.1: ohne Anmeldung Mail-Feld, Karte „Account: aus“, kein Request', async ({
    page,
  }) => {
    const db = await fakeNeon(page);
    await prepare(page, {});
    await adminView(page);
    await expect(deviceCard(page)).toContainText('Account: aus');
    await openSection(page, 'System');
    await expect(mail(page)).toBeVisible();
    await expect(btn(page, 'Code schicken')).toBeVisible();
    await expect(code(page)).toBeHidden();
    expect(db.calls).toEqual([]);
  });

  test('AT-122.2: Mail → Code → angemeldet; Requests nur an /api derselben Adresse', async ({
    page,
  }) => {
    const db = await fakeNeon(page);
    const hosts = new Set<string>();
    page.on('request', (r) => hosts.add(new URL(r.url()).host));
    await prepare(page, {});
    await openDevice(page);
    await mail(page).fill(` ${EMAIL.toUpperCase()} `);
    await btn(page, 'Code schicken').click();
    await expect(device(page).getByText(`Code aus der Mail an ${EMAIL}`)).toBeVisible();
    await expect(code(page)).toBeFocused();
    await code(page).fill(CODE);
    await btn(page, 'Anmelden').click();
    await expect(device(page).getByText(`Angemeldet als ${EMAIL}`)).toBeVisible();
    await expect(btn(page, 'Jetzt abgleichen')).toBeVisible();
    await expect(btn(page, 'Abmelden')).toBeVisible();
    expect(db.calls.slice(0, 2)).toEqual([
      'POST /api/auth/email-otp/send-verification-otp',
      'POST /api/auth/sign-in/email-otp',
    ]);
    expect(db.calls.every((c) => c.includes(' /api/auth/') || c.includes(' /api/data/'))).toBe(
      true,
    );
    expect([...hosts]).toEqual([new URL(page.url()).host]);
  });

  test('AT-122.3: falscher Code, dann zu viele Versuche', async ({ page }) => {
    await fakeNeon(page);
    await prepare(page, {});
    await openDevice(page);
    await mail(page).fill(EMAIL);
    await btn(page, 'Code schicken').click();
    await code(page).fill(WRONG);
    await btn(page, 'Anmelden').click();
    await expect(message(page)).toHaveText('Code stimmt nicht.');
    await expect(code(page)).toBeVisible();
    await code(page).fill(BLOCKED);
    await btn(page, 'Anmelden').click();
    await expect(message(page)).toHaveText('Bitte einen neuen Code anfordern.');
    await btn(page, 'Andere Adresse').click();
    await expect(mail(page)).toBeVisible();
  });

  test('AT-122.4: erster Abgleich lädt Kinder mit Namen samt Lernstand hoch', async ({ page }) => {
    const db = await fakeNeon(page);
    await prepare(page);
    await storeOnce(page, {
      version: 2,
      activeChildId: CHILD_ID,
      children: [
        {
          id: CHILD_ID,
          name: 'Lina',
          createdAt: T_OLD,
          updatedAt: T_OLD,
          progress: { en: {}, fr: { chat: { box: 2, seen: 3, lastSeenAt: T_OLD } }, ja: {} },
        },
        { id: ID_B, name: null, createdAt: T_OLD, updatedAt: T_OLD },
      ],
    });
    await openDevice(page);
    await signIn(page);
    await expect(message(page)).toHaveText(/^Gesichert: heute \d\d:\d\d$/);
    expect(db.children.map((c) => c.id)).toEqual([CHILD_ID]); // ohne Namen nicht
    expect(db.children[0]).toMatchObject({ name: 'Lina', deleted_at: null });
    expect(db.progress).toEqual([
      expect.objectContaining({ child_id: CHILD_ID, language: 'fr', word_id: 'chat', box: 2 }),
    ]);
    await btn(page, 'Zurück').click();
    await expect(deviceCard(page)).toContainText(/Gesichert: heute \d\d:\d\d/);
  });

  test('AT-122.5: zweites Gerät bekommt das Kind; neuerer Lernstand je Wort gewinnt', async ({
    page,
  }) => {
    const word = (child_id: string, word_id: string, box: number, at: string) => ({
      child_id,
      mode: 'speak',
      language: 'fr',
      word_id,
      box,
      seen: 1,
      last_seen_at: at,
      deleted: false,
      changed_at: at,
    });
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
      progress: [
        word(ID_B, 'chien', 3, T_OLD),
        word(CHILD_ID, 'chat', 4, T_NEW), // neuer als auf dem Gerät
        word(CHILD_ID, 'lait', 0, T_OLD), // älter als auf dem Gerät
      ],
    });
    await prepare(page);
    await storeOnce(page, {
      progress: {
        en: {},
        fr: {
          chat: { box: 1, seen: 1, lastSeenAt: T_OLD },
          lait: { box: 3, seen: 5, lastSeenAt: T_NEW },
        },
        ja: {},
      },
    });
    await openDevice(page);
    await signIn(page);
    await expect(message(page)).toHaveText(/^Gesichert/);
    const saved = await storedAll(page);
    const max = saved.children.find((c: { id: string }) => c.id === ID_B);
    expect(max).toMatchObject({ name: 'Max', roundMin: 8 });
    expect(max.progress.fr.chien.box).toBe(3);
    const lina = saved.children.find((c: { id: string }) => c.id === CHILD_ID);
    expect(lina.progress.fr.chat.box).toBe(4);
    expect(lina.progress.fr.lait.box).toBe(3);
    await openSection(page, 'Kinder');
    await expect(page.locator('.admin__child').filter({ hasText: 'Max' })).toHaveCount(1);
  });

  test('AT-122.6: Bewertung, Zurücksetzen und Löschen gehen als Änderungen hoch', async ({
    page,
  }) => {
    const db = await fakeNeon(page);
    await prepare(page, {});
    await signedIn(page);
    // Lernrunde: ein Wort bewerten
    await roundView(page);
    await btn(page, 'Auf Französisch anhören').click();
    await btn(page, 'Wusste ich').click();
    await hold(page, '.close-button');
    await expect(page.locator('[data-view="end"]')).toBeVisible();
    await page.clock.runFor(6_000); // kurz nach der Änderung wird abgeglichen
    await expect.poll(() => db.progress.length).toBe(1);
    const rated = db.progress[0];
    expect(rated).toMatchObject({
      child_id: CHILD_ID,
      mode: 'speak',
      language: 'fr',
      deleted: false,
    });

    // Elternbereich: Lernstand zurücksetzen, zweites Kind anlegen und wieder löschen
    await page.goto('./');
    await hold(page, '.app-header__icon');
    await openSection(page, 'Wörter');
    await btn(page, 'Lernstand zurücksetzen').click();
    await btn(page, 'Ja, zurücksetzen').click();
    await openSection(page, 'System');
    await btn(page, 'Jetzt abgleichen').click();
    await expect.poll(() => db.progress[0].deleted).toBe(true);

    await openSection(page, 'Kinder');
    await page.getByRole('textbox', { name: 'Name des neuen Kinds' }).fill('Max');
    await btn(page, 'Kind anlegen').click();
    await openSection(page, 'System');
    await btn(page, 'Jetzt abgleichen').click();
    await expect.poll(() => db.children.some((c) => c.name === 'Max')).toBe(true);
    await openSection(page, 'Kinder');
    await page
      .locator('.admin__child')
      .filter({ hasText: 'Max' })
      .getByRole('button', { name: 'Löschen' })
      .click();
    await btn(page, 'Ja, löschen').click();
    await openSection(page, 'System');
    await btn(page, 'Jetzt abgleichen').click();
    await expect
      .poll(() => db.children.find((c) => c.name === 'Max')?.deleted_at ?? null)
      .not.toBeNull();
    expect((await syncData(page)).outbox).toEqual({ children: {}, progress: {} });
  });

  test('AT-122.11: App geht in den Hintergrund – Änderung geht sofort hoch', async ({ page }) => {
    const db = await fakeNeon(page);
    await prepare(page, {});
    await signedIn(page);
    await roundView(page);
    await btn(page, 'Auf Französisch anhören').click();
    await btn(page, 'Wusste ich').click();
    await hold(page, '.close-button');
    await expect(page.locator('[data-view="end"]')).toBeVisible();
    await page.clock.runFor(1_000); // die 5 Sekunden sind noch nicht um
    expect(db.progress).toHaveLength(0);
    const pulls = db.calls.filter((c) => c.includes('sync_pull')).length;
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => db.progress.length).toBe(1);
    expect(db.calls.filter((c) => c.includes('sync_pull'))).toHaveLength(pulls);
  });

  test('AT-122.7: Datenbank nicht erreichbar bzw. Konto nicht freigegeben', async ({ page }) => {
    const db = await fakeNeon(page, { offline: true });
    await prepare(page, {});
    await openDevice(page);
    await signIn(page);
    await expect(message(page)).toHaveText('Noch nicht gesichert.');
    expect(Object.keys((await syncData(page)).outbox.children)).toEqual([CHILD_ID]);
    db.offline = false;
    db.forbidden = true;
    await btn(page, 'Jetzt abgleichen').click();
    await expect(message(page)).toHaveText('Diese Mail-Adresse ist nicht freigeschaltet.');
    db.forbidden = false;
    await btn(page, 'Jetzt abgleichen').click();
    await expect(message(page)).toHaveText(/^Gesichert/);
    expect(db.children.map((c) => c.id)).toEqual([CHILD_ID]);
  });

  test('AT-122.8: Abmelden – Daten bleiben, Mail-Feld kommt wieder', async ({ page }) => {
    const db = await fakeNeon(page);
    await prepare(page, {});
    await signedIn(page);
    await openDevice(page);
    await expect(device(page).getByText(`Angemeldet als ${EMAIL}`)).toBeVisible();
    const before = await storedAll(page);
    await btn(page, 'Abmelden').click();
    await expect(mail(page)).toBeVisible();
    expect(db.calls).toContain('POST /api/auth/sign-out');
    expect((await syncData(page)).email).toBeNull();
    expect((await storedAll(page)).children).toEqual(before.children);
    await leaveAdmin(page);
  });

  test('AT-122.9: Kind sieht nichts vom Abgleich', async ({ page }) => {
    await fakeNeon(page);
    await prepare(page, {});
    await signedIn(page, T_NEW);
    await roundView(page);
    for (const text of ['Account', 'Sichern', 'Gesichert', 'Angemeldet', EMAIL]) {
      await expect(page.getByText(text)).toHaveCount(0);
    }
  });
});
