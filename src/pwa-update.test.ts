// @vitest-environment jsdom
// Tests zur Vorlage `pwa-update.ts` (Skill `pwa`). Mit übernehmen; braucht Vitest mit jsdom.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

import {
  applyUpdate,
  checkForUpdate,
  onUpdateAvailable,
  RELOAD_FALLBACK_MS,
  resetForTests,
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
