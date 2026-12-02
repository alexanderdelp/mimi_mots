import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyUpdate, checkForUpdate, offlineLabel, type OfflineInfo } from '../src/offline';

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

describe('B-128 Update auf Knopfdruck (AT-128.4)', () => {
  /** Service Worker der Seite als Attrappe: Registrierung mit oder ohne wartende Version. */
  function fakeSw(waiting: { postMessage: (m: unknown) => void } | null) {
    const listeners: (() => void)[] = [];
    const reg = { waiting, update: vi.fn(() => Promise.resolve()) };
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: () => Promise.resolve(reg),
        addEventListener: (type: string, fn: () => void) => {
          if (type === 'controllerchange') listeners.push(fn);
        },
      },
    });
    return { reg, change: () => listeners.forEach((fn) => fn()) };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('wartende Version übernimmt per SKIP_WAITING, danach wird neu geladen', async () => {
    const posted: unknown[] = [];
    const sw = fakeSw({ postMessage: (m) => posted.push(m) });
    const reload = vi.fn();
    expect(await applyUpdate(reload)).toBe(true);
    expect(posted).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(reload).not.toHaveBeenCalled(); // erst, wenn die neue Version die Seite übernimmt
    sw.change();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('ohne wartende Version passiert nichts', async () => {
    fakeSw(null);
    const reload = vi.fn();
    expect(await applyUpdate(reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('sucht nach einer neuen Version und verträgt Fehler (offline)', async () => {
    const sw = fakeSw(null);
    await checkForUpdate();
    expect(sw.reg.update).toHaveBeenCalledOnce();
    sw.reg.update.mockImplementation(() => Promise.reject(new Error('offline')));
    await expect(checkForUpdate()).resolves.toBeUndefined();
  });
});
