// @vitest-environment jsdom
// Tests zur Vorlage `pwa-update.ts` (Skill `pwa`). Mit übernehmen; braucht jsdom (Kommentar in Zeile 1).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RegisterOptions = { onRegisterError?: (error: unknown) => void };
const pwa = vi.hoisted(() => ({ options: undefined as RegisterOptions | undefined }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: RegisterOptions) => {
    pwa.options = options;
    return () => undefined;
  },
}));

import {
  applyUpdate,
  checkForUpdate,
  markAppStarted,
  onUpdateAvailable,
  pwaRegisterError,
  RELOAD_FALLBACK_MS,
  resetForTests,
  startPwaUpdates,
  UPDATE_CHECK_MS,
  watchForUpdates,
} from './pwa-update';

type FakeWorker = EventTarget & { state: string; postMessage: ReturnType<typeof vi.fn> };

/** Wartender Service Worker zum Nachbilden des Ablaufs. */
function fakeWorker(state = 'installed'): FakeWorker {
  const sw = new EventTarget() as FakeWorker;
  sw.state = state;
  sw.postMessage = vi.fn();
  return sw;
}
const registrationWith = (waiting: unknown) =>
  ({ waiting }) as unknown as ServiceWorkerRegistration;

function useContainer(registration?: Partial<ServiceWorkerRegistration>) {
  const container = Object.assign(new EventTarget(), {
    getRegistration: async () => registration,
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  return container;
}

beforeEach(() => resetForTests());
afterEach(() => vi.useRealTimers());

describe('Jetzt aktualisieren', () => {
  beforeEach(() => vi.useFakeTimers());

  it('aktiviert die wartende Version und lädt nach dem Wechsel genau einmal neu', () => {
    const container = useContainer();
    const reload = vi.fn();
    const waiting = fakeWorker();
    applyUpdate(registrationWith(waiting), reload);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();
    container.dispatchEvent(new Event('controllerchange'));
    waiting.state = 'activated';
    waiting.dispatchEvent(new Event('statechange'));
    vi.advanceTimersByTime(RELOAD_FALLBACK_MS);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('lädt auch neu, wenn der Browser den Wechsel nicht meldet (iOS)', () => {
    useContainer();
    const reload = vi.fn();
    applyUpdate(registrationWith(fakeWorker()), reload);
    vi.advanceTimersByTime(RELOAD_FALLBACK_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('lädt sofort neu, wenn keine Version mehr wartet', () => {
    useContainer();
    const reload = vi.fn();
    applyUpdate(registrationWith(null), reload);
    expect(reload).toHaveBeenCalledOnce();
    applyUpdate(undefined, reload);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe('Nach Updates schauen', () => {
  it('beim Zurückkehren in die App und alle 30 Minuten, solange sichtbar', async () => {
    vi.useFakeTimers();
    const update = vi.fn(async () => undefined);
    let state = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => state, configurable: true });
    const stop = watchForUpdates({ update } as never);

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_MS);
    expect(update).toHaveBeenCalledTimes(1);

    state = 'hidden';
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_MS);
    expect(update).toHaveBeenCalledTimes(1); // im Hintergrund nicht

    state = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(update).toHaveBeenCalledTimes(2);

    stop();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_MS);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('von Hand: meldet „offline“, „current“ und „update“', async () => {
    useContainer({ update: async () => Promise.reject(new Error('offline')) } as never);
    expect(await checkForUpdate()).toBe('offline');

    useContainer({ update: async () => undefined, waiting: null, installing: null } as never);
    expect(await checkForUpdate()).toBe('current');

    const heard = vi.fn();
    onUpdateAvailable(heard);
    useContainer({
      update: async () => undefined,
      waiting: fakeWorker(),
      installing: null,
    } as never);
    expect(await checkForUpdate()).toBe('update');
    expect(heard).toHaveBeenCalledOnce();
  });

  it('von Hand: wartet, bis eine gerade ladende Version bereitsteht', async () => {
    const installing = fakeWorker('installing');
    const reg = { update: async () => undefined, waiting: null as unknown, installing };
    useContainer(reg as never);
    const result = checkForUpdate();
    await Promise.resolve();
    await Promise.resolve();
    reg.waiting = installing;
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));
    expect(await result).toBe('update');
  });
});

describe('Anmeldung', () => {
  it('merkt sich einen Fehler bei der Anmeldung für die Statusseite', () => {
    useContainer();
    startPwaUpdates();
    pwa.options?.onRegisterError?.(
      new TypeError('Failed to register a ServiceWorker: A bad HTTP response code (404)'),
    );
    expect(pwaRegisterError()).toContain('(404)');
  });

  it('gesperrte Service Worker sind kein Fehler: Die Anmeldung liefert dann keine Registrierung', () => {
    // workbox-window liest dann `registration.waiting` von undefined (z. B. Playwright `serviceWorkers: 'block'`)
    for (const message of [
      "Cannot read properties of undefined (reading 'waiting')", // Chrome
      "undefined is not an object (evaluating 'this._registration.waiting')", // Safari
      'can\'t access property "waiting", this._registration is undefined', // Firefox
    ]) {
      resetForTests();
      useContainer();
      startPwaUpdates();
      pwa.options?.onRegisterError?.(new TypeError(message));
      expect(pwaRegisterError(), message).toBeUndefined();
    }
  });
});

describe('Notausgang', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-started');
    document.body.replaceChildren();
  });

  it('markAppStarted schaltet ihn ab', () => {
    markAppStarted();
    expect(document.documentElement.hasAttribute('data-started')).toBe(true);
  });

  it('markAppStarted entfernt ein schon gezeigtes „Reparieren“ (Start nach mehr als 8 s)', () => {
    const rescue = document.createElement('div');
    rescue.id = 'rescue';
    document.body.append(rescue);
    markAppStarted();
    expect(document.getElementById('rescue')).toBeNull();
  });
});

describe('Hinweis', () => {
  it('erreicht auch Zuhörer, die sich erst später anmelden', async () => {
    useContainer({
      update: async () => undefined,
      waiting: fakeWorker(),
      installing: null,
    } as never);
    await checkForUpdate();
    const late = vi.fn();
    const stop = onUpdateAvailable(late);
    expect(late).toHaveBeenCalledOnce();
    stop();
  });
});
