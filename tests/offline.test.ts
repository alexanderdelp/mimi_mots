// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { offlineLabel, readOfflineInfo, watchInstallation, type OfflineInfo } from '../src/offline';
import { pwaRegisterError } from '../src/pwa-update';

// Anmelden und Updates: Vorlage aus dem Skill pwa (eigene Tests in src/pwa-update.test.ts)
vi.mock('../src/pwa-update', () => ({ pwaRegisterError: vi.fn(() => undefined) }));

const ready: OfflineInfo = {
  supported: true,
  registered: true,
  active: true,
  controlled: true,
  installing: false,
  waiting: false,
  files: 236,
  persisted: true,
  error: null,
  installFailed: false,
};

describe('B-120 offlineLabel (AT-120.4)', () => {
  it('bereit mit Zahl der Dateien', () => {
    expect(offlineLabel(ready)).toBe('Bereit · 236 Dateien');
  });

  it('Update lädt, wartet oder ist abgebrochen', () => {
    expect(offlineLabel({ ...ready, installing: true })).toBe('Bereit · 236 Dateien · Update lädt');
    expect(offlineLabel({ ...ready, waiting: true })).toBe('Bereit · 236 Dateien · Update wartet');
    expect(offlineLabel({ ...ready, installFailed: true })).toBe(
      'Bereit · 236 Dateien · Update unterbrochen, neuer Versuch beim nächsten Start',
    );
  });

  it('Speicher nicht dauerhaft wird genannt, unbekannt nicht', () => {
    expect(offlineLabel({ ...ready, persisted: false })).toBe(
      'Bereit · 236 Dateien · nicht dauerhaft',
    );
    expect(offlineLabel({ ...ready, persisted: null })).toBe('Bereit · 236 Dateien');
  });

  it('aktiv, aber diese Seite noch nicht bedient: alles geladen = vollständig', () => {
    expect(offlineLabel({ ...ready, controlled: false })).toBe('Vollständig · 236 Dateien');
  });

  it('erste Installation lädt oder ist pausiert (lädt gerade nicht, unvollständig)', () => {
    const first = { ...ready, active: false, controlled: false, files: 120 };
    expect(offlineLabel({ ...first, installing: true })).toBe('Lädt … · 120 Dateien');
    expect(offlineLabel({ ...first, installFailed: true })).toBe('Pausiert · 120 Dateien');
    expect(offlineLabel({ ...first, files: 0 })).toBe('Pausiert · 0 Dateien');
  });

  it('ohne Registrierung: Fehler oder kein Service Worker', () => {
    const none = { ...ready, registered: false, active: false, controlled: false, files: 0 };
    expect(offlineLabel(none)).toBe('Kein Service Worker');
    expect(offlineLabel({ ...none, error: 'Load failed' })).toBe('Fehler: Load failed');
  });

  it('Fehler beim Anmelden stört nicht, wenn schon einer aktiv ist (offline normal)', () => {
    expect(offlineLabel({ ...ready, error: 'Load failed' })).toBe('Bereit · 236 Dateien');
  });

  it('Browser ohne Service Worker', () => {
    expect(offlineLabel({ ...ready, supported: false })).toBe('Nicht möglich (Browser)');
  });
});

describe('Zeile „Installation“ mit der Anmeldung aus pwa-update.ts', () => {
  type FakeWorker = EventTarget & { state: string };
  const worker = (state = 'installing') =>
    Object.assign(new EventTarget(), { state }) as FakeWorker;
  const setState = (sw: FakeWorker, state: string) => {
    sw.state = state;
    sw.dispatchEvent(new Event('statechange'));
  };

  /** Service Worker der Seite als Attrappe: aktiv, bedient die Seite, ohne Precache. */
  function useRegistration(reg: Partial<ServiceWorkerRegistration> | undefined) {
    const container = {
      controller: reg ? {} : null,
      getRegistration: async () => reg,
      ready: new Promise(() => undefined), // die Registrierung kommt hier über getRegistration
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  }

  afterEach(() => {
    vi.mocked(pwaRegisterError).mockReturnValue(undefined);
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('zeigt den Fehler beim Anmelden, solange kein Service Worker aktiv ist', async () => {
    useRegistration(undefined);
    vi.mocked(pwaRegisterError).mockReturnValue('Load failed');
    const info = await readOfflineInfo();
    expect(info.error).toBe('Load failed');
    expect(offlineLabel(info)).toBe('Fehler: Load failed');
  });

  it('merkt sich ein abgebrochenes Update, bis ein neues fertig ist', async () => {
    const reg = Object.assign(new EventTarget(), {
      active: worker('activated'),
      installing: null as FakeWorker | null,
      waiting: null,
    });
    useRegistration(reg as unknown as ServiceWorkerRegistration);
    watchInstallation();
    window.dispatchEvent(new Event('load'));
    await vi.waitFor(async () => expect((await readOfflineInfo()).registered).toBe(true));

    const broken = worker();
    reg.installing = broken;
    reg.dispatchEvent(new Event('updatefound'));
    reg.installing = null;
    setState(broken, 'redundant'); // z. B. eine Datei ließ sich nicht laden
    expect(offlineLabel(await readOfflineInfo())).toBe(
      'Bereit · 0 Dateien · Update unterbrochen, neuer Versuch beim nächsten Start',
    );

    const next = worker();
    reg.installing = next;
    reg.dispatchEvent(new Event('updatefound'));
    setState(next, 'installed');
    reg.installing = null;
    expect(offlineLabel(await readOfflineInfo())).toBe('Bereit · 0 Dateien');
  });
});
