import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../src/state';
import { childDefaults, newChild, type AppData } from '../src/storage';
import { ApiError, createApi, jwtExpiry, type Api } from '../src/sync/api';
import type { Pull, Push } from '../src/sync/merge';
import { SYNC_KEY, loadSync, startSync } from '../src/sync/sync';

const T0 = '2026-11-20T08:00:00.000Z';
const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

class MemoryStorage {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

function app(): AppData {
  const lina = {
    ...newChild(new Date(T0), { ...childDefaults(), name: 'Lina' }),
    id: ID_A,
    progress: { en: { cat: { box: 2, seen: 3, lastSeenAt: T0 } }, fr: {}, ja: {} },
  };
  return { version: 2, activeChildId: ID_A, children: [lina] };
}

function fakeApi(remote: Partial<Pull> = {}) {
  const pushes: Push[] = [];
  const api: Api & { pushes: Push[] } = {
    pushes,
    sendCode: vi.fn(async () => {}),
    signIn: vi.fn(async (email: string) => ({ email })),
    session: vi.fn(async () => null),
    signOut: vi.fn(async () => {}),
    pull: vi.fn(async () => ({
      now: '2026-11-29T10:00:00.000Z',
      children: [],
      progress: [],
      ...remote,
    })),
    push: vi.fn(async (body: Push) => {
      pushes.push(body);
    }),
  };
  return api;
}

const now = () => new Date('2026-11-29T09:00:00.000Z');
const noDelay = () => () => {};

describe('B-122 Abgleich', () => {
  it('ohne Anmeldung kein Request nach außen', async () => {
    const api = fakeApi();
    const store = createStore(app(), false, now);
    startSync(store, api, { storage: new MemoryStorage(), events: false, delay: noDelay, now });
    store.dispatch({ type: 'enter' });
    expect(api.pull).not.toHaveBeenCalled();
    expect(api.push).not.toHaveBeenCalled();
  });

  it('anmelden: Code schicken, Code eingeben, erster Abgleich lädt alles hoch', async () => {
    const api = fakeApi();
    const storage = new MemoryStorage();
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, { storage, events: false, delay: noDelay, now });
    await sync.sendCode('  Eltern@Example.org ');
    expect(api.sendCode).toHaveBeenCalledWith('eltern@example.org');
    expect(sync.status().phase).toBe('code');
    await sync.signIn(' 123456 ');
    expect(api.signIn).toHaveBeenCalledWith('eltern@example.org', '123456');
    expect(sync.status()).toMatchObject({
      phase: 'in',
      email: 'eltern@example.org',
      problem: null,
    });
    expect(api.pull).toHaveBeenCalledWith(null);
    expect(api.pushes[0].children.map((c) => c.id)).toEqual([ID_A]);
    expect(api.pushes[0].progress).toHaveLength(1);
    const saved = loadSync(storage);
    expect(saved.email).toBe('eltern@example.org');
    expect(saved.outbox).toEqual({ children: {}, progress: {} });
    expect(saved.lastSyncAt).toBe(now().toISOString());
  });

  it('falscher Code bzw. zu viele Versuche: Hinweis, Codefeld bleibt', async () => {
    const api = fakeApi();
    api.signIn = vi.fn(async () => {
      throw new ApiError('code');
    });
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, {
      storage: new MemoryStorage(),
      events: false,
      delay: noDelay,
    });
    await sync.sendCode('e@example.org');
    await sync.signIn('1');
    expect(sync.status()).toMatchObject({ phase: 'code', error: 'code' });
    api.signIn = vi.fn(async () => {
      throw new ApiError('attempts');
    });
    await sync.signIn('2');
    expect(sync.status().error).toBe('attempts');
  });

  it('Kind aus der Datenbank kommt dazu; Änderungen danach gehen beim nächsten Mal hoch', async () => {
    const api = fakeApi({
      children: [
        {
          id: ID_B,
          name: 'Mia',
          data: {},
          created_at: T0,
          changed_at: T0,
          deleted_at: null,
        },
      ],
    });
    const storage = new MemoryStorage();
    let run: (() => void) | null = null;
    const delay = (fn: () => void) => {
      run = fn;
      return () => (run = null);
    };
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, { storage, events: false, delay, now });
    await sync.sendCode('e@example.org');
    await sync.signIn('123456');
    expect(store.getState().children.map((c) => c.id)).toEqual([ID_A, ID_B]);
    expect(run).toBeNull(); // selbst übernommen: nichts zurückschicken
    store.dispatch({ type: 'admin' });
    store.dispatch({ type: 'roundMin', minutes: 8 });
    expect(loadSync(storage).outbox.children[ID_A]).toEqual({ at: now().toISOString() });
    expect(run).not.toBeNull();
    run!();
    await sync.syncNow();
    const later = api.pushes.slice(1).flatMap((p) => p.children);
    expect(later).toHaveLength(1);
    expect(later[0]).toMatchObject({ id: ID_A, data: expect.objectContaining({ roundMin: 8 }) });
  });

  it('nicht erreichbar oder nicht freigegeben: Hinweis, nichts geht verloren', async () => {
    const api = fakeApi();
    const storage = new MemoryStorage();
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, { storage, events: false, delay: noDelay, now });
    api.pull = vi.fn(async () => {
      throw new ApiError('offline');
    });
    await sync.sendCode('e@example.org');
    await sync.signIn('123456');
    expect(sync.status()).toMatchObject({ phase: 'in', problem: 'offline', lastSyncAt: null });
    expect(Object.keys(loadSync(storage).outbox.children)).toEqual([ID_A]);
    api.pull = vi.fn(async () => {
      throw new ApiError('forbidden');
    });
    await sync.syncNow();
    expect(sync.status().problem).toBe('forbidden');
    expect(store.getState().children).toHaveLength(1);
  });

  it('abgelaufene Sitzung bzw. Abmelden: abgemeldet, Daten der Kinder bleiben', async () => {
    const api = fakeApi();
    const storage = new MemoryStorage();
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, { storage, events: false, delay: noDelay, now });
    await sync.sendCode('e@example.org');
    await sync.signIn('123456');
    await sync.signOut();
    expect(api.signOut).toHaveBeenCalled();
    expect(sync.status().phase).toBe('out');
    expect(loadSync(storage).email).toBeNull();
    expect(store.getState().data.progress.en.cat).toBeDefined();

    await sync.sendCode('e@example.org');
    await sync.signIn('123456');
    api.pull = vi.fn(async () => {
      throw new ApiError('session');
    });
    await sync.syncNow();
    expect(sync.status().phase).toBe('out');
  });

  it('während einer Lernrunde wird nur hochgeladen, nicht übernommen', async () => {
    const api = fakeApi();
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, {
      storage: new MemoryStorage(),
      events: false,
      delay: noDelay,
      now,
    });
    await sync.sendCode('e@example.org');
    await sync.signIn('123456');
    store.dispatch({ type: 'enter' });
    store.dispatch({
      type: 'select',
      settings: { companion: 'mimi', language: 'en', mode: 'speak' },
    });
    store.dispatch({ type: 'play' });
    expect(store.getState().view).toBe('round');
    const pulls = (api.pull as ReturnType<typeof vi.fn>).mock.calls.length;
    await sync.syncNow();
    expect((api.pull as ReturnType<typeof vi.fn>).mock.calls.length).toBe(pulls);
  });

  it('in den Hintergrund: Vorgemerktes sofort senden, ohne abzuholen', async () => {
    const api = fakeApi();
    const storage = new MemoryStorage();
    let pending: (() => void) | null = null;
    const delay = (fn: () => void) => {
      pending = fn;
      return () => (pending = null);
    };
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, { storage, events: false, delay, now });
    await sync.sendCode('e@example.org');
    await sync.signIn('123456');
    const pulls = vi.mocked(api.pull).mock.calls.length;
    const pushes = api.pushes.length;

    await sync.flush(); // nichts vorgemerkt: kein Request
    expect(api.pushes).toHaveLength(pushes);

    store.dispatch({ type: 'admin' });
    store.dispatch({ type: 'roundMin', minutes: 8 });
    expect(pending).not.toBeNull();
    await sync.flush();
    expect(pending).toBeNull(); // die 5 Sekunden entfallen
    expect(api.pull).toHaveBeenCalledTimes(pulls);
    expect(api.pushes).toHaveLength(pushes + 1);
    expect(api.pushes.at(-1)!.children[0]).toMatchObject({ id: ID_A });
    expect(loadSync(storage).outbox.children).toEqual({});
  });

  it('in den Hintergrund ohne Anmeldung: nichts geht raus', async () => {
    const api = fakeApi();
    const store = createStore(app(), false, now);
    const sync = startSync(store, api, {
      storage: new MemoryStorage(),
      events: false,
      delay: noDelay,
      now,
    });
    store.dispatch({ type: 'admin' });
    store.dispatch({ type: 'roundMin', minutes: 8 });
    await sync.flush();
    expect(api.push).not.toHaveBeenCalled();
    expect(api.pull).not.toHaveBeenCalled();
  });

  it('kaputter Speicher des Abgleichs: abgemeldet, ohne Absturz', () => {
    const storage = new MemoryStorage();
    storage.setItem(SYNC_KEY, '{kaputt');
    expect(loadSync(storage).email).toBeNull();
    storage.setItem(
      SYNC_KEY,
      JSON.stringify({ version: 1, email: 'e@x.org', outbox: { progress: { a: 'nein' } } }),
    );
    expect(loadSync(storage)).toMatchObject({
      email: 'e@x.org',
      outbox: { children: {}, progress: {} },
    });
  });
});

describe('B-122 API-Client', () => {
  const jwt = (exp: number) => `x.${btoa(JSON.stringify({ exp })).replace(/=+$/, '')}.y`;

  it('liest den Ablauf aus dem JWT', () => {
    expect(jwtExpiry(jwt(1234))).toBe(1234);
    expect(jwtExpiry('kaputt')).toBe(0);
  });

  it('Anmeldung und Datenbank nur über /api derselben Adresse; JWT einmal holen', async () => {
    const calls: string[] = [];
    const send = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url === '/api/auth/token') return Response.json({ token: jwt(2_000_000_000) });
      if (url === '/api/auth/sign-in/email-otp')
        return Response.json({ user: { email: 'e@x.org' } });
      if (url.startsWith('/api/data/rpc/sync_pull'))
        return Response.json({ now: T0, children: [], progress: [] });
      return new Response(null, { status: 204 });
    });
    const api = createApi(send, () => 1_000_000_000_000);
    await api.sendCode('e@x.org');
    await api.signIn('e@x.org', '123456');
    await api.pull(null);
    await api.push({ children: [], progress: [] }); // nichts zu tun
    await api.push({ children: [], progress: [{} as never] });
    expect(calls).toEqual([
      'POST /api/auth/email-otp/send-verification-otp',
      'POST /api/auth/sign-in/email-otp',
      'GET /api/auth/token',
      'POST /api/data/rpc/sync_pull',
      'POST /api/data/rpc/sync_push',
    ]);
    const pushInit = send.mock.calls.at(-1)![1]!;
    expect((pushInit.headers as Record<string, string>).authorization).toMatch(/^Bearer x\./);
  });

  it('Fehler der Anmeldung und der Datenbank werden zu Arten', async () => {
    const respond = (status: number, body: unknown) =>
      createApi(async () => Response.json(body, { status }));
    await expect(respond(400, { code: 'INVALID_OTP' }).signIn('e', '1')).rejects.toMatchObject({
      kind: 'code',
    });
    await expect(
      respond(403, { code: 'TOO_MANY_ATTEMPTS' }).signIn('e', '1'),
    ).rejects.toMatchObject({
      kind: 'attempts',
    });
    const offline = createApi(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(offline.sendCode('e')).rejects.toMatchObject({ kind: 'offline' });
    const forbidden = createApi(async (url) =>
      url === '/api/auth/token'
        ? Response.json({ token: jwt(2_000_000_000) })
        : Response.json({ code: '42501', message: 'not allowed' }, { status: 403 }),
    );
    await expect(forbidden.pull(null)).rejects.toMatchObject({ kind: 'forbidden' });
    const noSession = createApi(async () => new Response(null, { status: 401 }));
    await expect(noSession.pull(null)).rejects.toMatchObject({ kind: 'session' });
  });
});
