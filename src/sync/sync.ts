/**
 * B-122: Abgleich im Hintergrund. Ohne Anmeldung passiert nichts (kein Request nach außen).
 * Angemeldet wird abgeglichen beim Start, wenn die App wieder sichtbar oder online wird, kurz nach
 * jeder Änderung und auf Knopfdruck im Elternbereich. Abgleich = abholen, übernehmen, hochladen;
 * während einer Lernrunde wird nur hochgeladen (übernommen wird danach).
 *
 * Gespeichert wird unter einem eigenen Schlüssel neben `mimi-mots:v2` – das Speicherformat der
 * Kinder bleibt unverändert. Fehlt der Schlüssel oder ist er kaputt, gilt „nicht angemeldet“; die
 * Daten der Kinder berührt das nie.
 */
import { childrenOf, type Store } from '../state';
import type { Child } from '../storage';
import { ApiError, type Api } from './api';
import {
  afterPush,
  applyPull,
  buildPush,
  emptyOutbox,
  initialOutbox,
  recordChanges,
  type Outbox,
} from './merge';

export const SYNC_KEY = 'mimi-mots:sync:v1';

/** Gespeicherter Stand des Abgleichs. */
export interface SyncData {
  version: 1;
  /** angemeldete Mail-Adresse; null = nicht angemeldet */
  email: string | null;
  /** Zeit der Datenbank beim letzten Abholen (Merkpunkt) */
  cursor: string | null;
  /** Zeit des letzten vollständigen Abgleichs (Gerät) */
  lastSyncAt: string | null;
  outbox: Outbox;
}

export type SyncProblem = 'offline' | 'forbidden' | 'server' | null;

/** Was die Gerät-Seite zeigt. */
export interface SyncStatus {
  /** 'out': abgemeldet; 'code': Code angefordert; 'in': angemeldet */
  phase: 'out' | 'code' | 'in';
  email: string | null;
  busy: boolean;
  lastSyncAt: string | null;
  problem: SyncProblem;
  /** Fehler der letzten Anmelde-Aktion (Code schicken bzw. anmelden) */
  error: 'code' | 'attempts' | 'email' | 'offline' | 'server' | null;
}

export interface Sync {
  status(): SyncStatus;
  subscribe(listener: (status: SyncStatus) => void): () => void;
  sendCode(email: string): Promise<void>;
  /** Zurück zum Mail-Feld (andere Adresse). */
  cancelCode(): void;
  signIn(code: string): Promise<void>;
  signOut(): Promise<void>;
  syncNow(): Promise<void>;
  /** Vorgemerkte Änderungen sofort senden, ohne abzuholen (App geht in den Hintergrund). */
  flush(): Promise<void>;
  stop(): void;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function sanitizeOutbox(raw: unknown): Outbox {
  const outbox = emptyOutbox();
  if (!isObject(raw)) return outbox;
  if (isObject(raw.children)) {
    for (const [id, value] of Object.entries(raw.children)) {
      if (!isObject(value) || !isTime(value.at)) continue;
      const deleted = value.deleted;
      outbox.children[id] =
        isObject(deleted) && typeof deleted.name === 'string' && isTime(deleted.createdAt)
          ? { at: value.at, deleted: { name: deleted.name, createdAt: deleted.createdAt } }
          : { at: value.at };
    }
  }
  if (isObject(raw.progress)) {
    for (const [key, at] of Object.entries(raw.progress)) if (isTime(at)) outbox.progress[key] = at;
  }
  return outbox;
}

export function emptySync(): SyncData {
  return { version: 1, email: null, cursor: null, lastSyncAt: null, outbox: emptyOutbox() };
}

export function loadSync(storage: Storage | null): SyncData {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(SYNC_KEY) ?? 'null');
    if (!isObject(raw) || raw.version !== 1) return emptySync();
    return {
      version: 1,
      email: typeof raw.email === 'string' && raw.email !== '' ? raw.email : null,
      cursor: isTime(raw.cursor) ? raw.cursor : null,
      lastSyncAt: isTime(raw.lastSyncAt) ? raw.lastSyncAt : null,
      outbox: sanitizeOutbox(raw.outbox),
    };
  } catch {
    return emptySync();
  }
}

function saveSync(storage: Storage | null, data: SyncData): void {
  try {
    storage?.setItem(SYNC_KEY, JSON.stringify(data));
  } catch {
    // Speicher voll oder gesperrt: der Abgleich holt es beim nächsten Mal nach
  }
}

/** Abholen etwas überlappend, falls Schreibvorgänge in der Datenbank verzögert sichtbar werden. */
const OVERLAP_MS = 60_000;
/** Wartezeit nach einer Änderung, damit eine Runde nicht jedes Wort einzeln schickt. */
export const PUSH_DELAY_MS = 5_000;

export interface SyncOptions {
  storage?: Storage | null;
  now?: () => Date;
  /** Fürs Abgleichen nach Änderungen; in Tests ersetzbar. */
  delay?: (fn: () => void, ms: number) => () => void;
  /** Ereignisse der Seite (sichtbar, online); in Tests weglassen. */
  events?: boolean;
}

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function startSync(store: Store, api: Api, options: SyncOptions = {}): Sync {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const now = options.now ?? (() => new Date());
  const delay =
    options.delay ??
    ((fn: () => void, ms: number) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    });

  let data = loadSync(storage);
  let status: SyncStatus = {
    phase: data.email ? 'in' : 'out',
    email: data.email,
    busy: false,
    lastSyncAt: data.lastSyncAt,
    problem: null,
    error: null,
  };
  let pendingEmail: string | null = null;
  const listeners = new Set<(s: SyncStatus) => void>();
  const setStatus = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    listeners.forEach((l) => l(status));
  };
  const write = (next: SyncData) => {
    data = next;
    saveSync(storage, data);
  };

  // Änderungen der Kinder mitschreiben (nur angemeldet; vor dem Anmelden nimmt der erste
  // Abgleich ohnehin alles mit). `applying`: selbst übernommene Stände nicht zurückschicken.
  let applying = false;
  let cancelPush: (() => void) | null = null;
  const schedule = () => {
    cancelPush?.();
    cancelPush = delay(() => {
      cancelPush = null;
      void run();
    }, PUSH_DELAY_MS);
  };
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.view !== 'round' && previous.view === 'round' && data.email) schedule();
    if (applying || !data.email) return;
    if (
      state.data === previous.data &&
      state.children === previous.children &&
      state.childId === previous.childId
    ) {
      return;
    }
    const before = childrenOf(previous);
    const after = childrenOf(state);
    const outbox = recordChanges(data.outbox, before, after, now().toISOString());
    if (outbox === data.outbox) return;
    write({ ...data, outbox });
    schedule();
  });

  let running: Promise<void> | null = null;
  let again = false;

  const cycle = async (pushOnly: boolean) => {
    if (!data.email) return;
    setStatus({ busy: true });
    try {
      if (!pushOnly && store.getState().view !== 'round') {
        const pull = await api.pull(
          data.cursor ? new Date(Date.parse(data.cursor) - OVERLAP_MS).toISOString() : null,
        );
        if (!data.email) return;
        const local: Child[] = childrenOf(store.getState());
        const applied = applyPull(local, data.outbox, pull);
        if (applied.changed && store.getState().view !== 'round') {
          applying = true;
          try {
            store.dispatch({ type: 'syncChildren', children: applied.children });
          } finally {
            applying = false;
          }
        }
        // Nur weiterrücken, wenn übernommen wurde (sonst beim nächsten Mal noch einmal holen)
        if (!applied.changed || store.getState().view !== 'round') {
          write({ ...data, outbox: applied.outbox, cursor: pull.now });
        }
      }
      const sent = data.outbox;
      const push = buildPush(sent, childrenOf(store.getState()));
      await api.push(push);
      if (!data.email) return;
      const at = now().toISOString();
      write({ ...data, outbox: afterPush(data.outbox, push, sent), lastSyncAt: at });
      setStatus({ lastSyncAt: at, problem: null });
    } catch (error) {
      const kind = error instanceof ApiError ? error.kind : 'server';
      if (kind === 'session') {
        // Sitzung abgelaufen oder beendet: abgemeldet, Daten bleiben
        write({ ...data, email: null, cursor: null });
        setStatus({ phase: 'out', email: null, problem: null });
        return;
      }
      setStatus({
        problem: kind === 'forbidden' ? 'forbidden' : kind === 'offline' ? 'offline' : 'server',
      });
    } finally {
      setStatus({ busy: false });
    }
  };

  const run = (pushOnly = false): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let only = pushOnly;
      do {
        again = false;
        await cycle(only);
        only = false;
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  };

  // In den Hintergrund: Vorgemerktes sofort senden (iOS hält die App danach bald an; was nicht
  // mehr rausgeht, bleibt vorgemerkt). Zurück im Vordergrund: abholen und senden.
  const flush = (): Promise<void> => {
    if (!data.email) return Promise.resolve();
    const pending =
      cancelPush !== null ||
      Object.keys(data.outbox.children).length > 0 ||
      Object.keys(data.outbox.progress).length > 0;
    if (!pending) return Promise.resolve();
    cancelPush?.();
    cancelPush = null;
    return run(true);
  };
  const onVisible = () => {
    if (!data.email) return;
    if (document.visibilityState === 'hidden') void flush();
    else void run();
  };
  const onOnline = () => {
    if (data.email) void run();
  };
  if (options.events !== false && typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
  }
  if (data.email) void run();

  return {
    status: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async sendCode(email) {
      const clean = email.trim().toLowerCase();
      setStatus({ busy: true, error: null });
      try {
        await api.sendCode(clean);
        pendingEmail = clean;
        setStatus({ phase: 'code', email: clean });
      } catch (error) {
        const kind = error instanceof ApiError ? error.kind : 'server';
        setStatus({ error: kind === 'email' || kind === 'offline' ? kind : 'server' });
      } finally {
        setStatus({ busy: false });
      }
    },
    cancelCode() {
      pendingEmail = null;
      setStatus({ phase: 'out', email: null, error: null });
    },
    async signIn(code) {
      if (!pendingEmail) return;
      setStatus({ busy: true, error: null });
      try {
        const { email } = await api.signIn(pendingEmail, code.trim());
        pendingEmail = null;
        // Erster Abgleich: alles auf dem Gerät gilt als geändert, abgeholt wird alles
        write({
          ...data,
          email,
          cursor: null,
          outbox: initialOutbox(childrenOf(store.getState())),
        });
        setStatus({ phase: 'in', email, problem: null, busy: false });
        await run();
      } catch (error) {
        const kind = error instanceof ApiError ? error.kind : 'server';
        setStatus({
          error: kind === 'code' || kind === 'attempts' || kind === 'offline' ? kind : 'server',
          busy: false,
        });
      }
    },
    async signOut() {
      cancelPush?.();
      write({ ...emptySync() });
      setStatus({ phase: 'out', email: null, lastSyncAt: null, problem: null, error: null });
      try {
        await api.signOut();
      } catch {
        // offline: das Cookie verfällt von selbst; auf dem Gerät ist abgemeldet
      }
    },
    syncNow: () => run(),
    flush,
    stop() {
      unsubscribe();
      cancelPush?.();
      if (options.events !== false && typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', onOnline);
      }
    },
  };
}
