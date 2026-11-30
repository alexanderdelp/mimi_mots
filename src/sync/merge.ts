/**
 * B-122: Abgleich mit der Datenbank – reine Funktionen ohne Netz und ohne Speicher.
 *
 * Lokal bleibt `AppData` (storage.ts) unverändert die Hauptquelle. Was sich seit dem letzten
 * Abgleich geändert hat, merkt sich ein Postausgang (`Outbox`) mit der Zeit der Änderung auf dem
 * Gerät – je Kind (Name und Einstellungen) und je Wort (Lernstand). Gelöschte Kinder und
 * zurückgesetzte Wörter stehen dort als Markierung. Beim Abgleich gewinnt je Zeile die neuere
 * Änderung, egal von welchem Gerät.
 */
import {
  LANGUAGES,
  MAX_CHILDREN,
  MODES,
  sanitizeChild,
  type Child,
  type ChildData,
  type Mode,
  type Progress,
  type WordProgress,
} from '../storage';
import { progressKey } from '../state';
import type { Language } from '../data/words';
import { isUuid } from '../uuid';

/** Ein Kind im Postausgang: Zeit der Änderung; gelöschte Kinder mit dem, was die Zeile braucht. */
export interface PendingChild {
  at: string;
  deleted?: { name: string; createdAt: string };
}

export interface Outbox {
  children: Record<string, PendingChild>;
  /** Schlüssel `childId|mode|language|wordId` → Zeit der Änderung */
  progress: Record<string, string>;
}

/** Zeile `children` der Datenbank. */
export interface RemoteChild {
  id: string;
  name: string;
  data: unknown;
  created_at: string;
  changed_at: string;
  deleted_at: string | null;
}

/** Zeile `word_progress` der Datenbank. */
export interface RemoteProgress {
  child_id: string;
  mode: Mode;
  language: Language;
  word_id: string;
  box: number;
  seen: number;
  last_seen_at: string;
  deleted: boolean;
  changed_at: string;
}

export interface Pull {
  now: string;
  children: RemoteChild[];
  progress: RemoteProgress[];
}

export interface Push {
  children: RemoteChild[];
  progress: RemoteProgress[];
}

export const emptyOutbox = (): Outbox => ({ children: {}, progress: {} });

export const progressId = (child: string, mode: Mode, language: Language, word: string) =>
  `${child}|${mode}|${language}|${word}`;

function parseProgressId(
  key: string,
): { child: string; mode: Mode; language: Language; word: string } | null {
  const [child, mode, language, ...rest] = key.split('|');
  const word = rest.join('|');
  if (!MODES.includes(mode as Mode) || !LANGUAGES.includes(language as Language) || !word) {
    return null;
  }
  return { child, mode: mode as Mode, language: language as Language, word };
}

/** Name und Lernstand gehören in eigene Spalten bzw. Zeilen, der Rest in `data`. */
export function settingsOf(child: ChildData): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { name, progress, listenProgress, ...rest } = child;
  return rest;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const sameEntry = (a: WordProgress | undefined, b: WordProgress | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.box === b.box &&
    a.seen === b.seen &&
    a.lastSeenAt === b.lastSeenAt);

const later = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/** Alle Lernstand-Schlüssel eines Kinds, deren Eintrag sich zwischen vorher und nachher unterscheidet. */
function changedWords(child: string, before: ChildData | null, after: ChildData | null): string[] {
  const keys: string[] = [];
  for (const mode of MODES) {
    const key = progressKey(mode);
    for (const language of LANGUAGES) {
      const a = before?.[key][language] ?? {};
      const b = after?.[key][language] ?? {};
      for (const word of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!sameEntry(a[word], b[word])) keys.push(progressId(child, mode, language, word));
      }
    }
  }
  return keys;
}

/**
 * Trägt ein, was sich zwischen zwei Ständen geändert hat (neue, geänderte, gelöschte Kinder;
 * Lernstand je Wort). Gibt denselben Postausgang zurück, wenn sich nichts geändert hat.
 */
export function recordChanges(
  outbox: Outbox,
  before: readonly Child[],
  after: readonly Child[],
  at: string,
): Outbox {
  const children = { ...outbox.children };
  const progress = { ...outbox.progress };
  let changed = false;
  for (const old of before) {
    if (after.some((c) => c.id === old.id)) continue;
    if (old.name !== null) {
      children[old.id] = { at, deleted: { name: old.name, createdAt: old.createdAt } };
    } else delete children[old.id]; // nie hochgeladen: nichts zu löschen
    changed = true;
  }
  for (const child of after) {
    const old = before.find((c) => c.id === child.id) ?? null;
    if (!old || old.name !== child.name || !same(settingsOf(old), settingsOf(child))) {
      children[child.id] = { at };
      changed = true;
    }
    for (const key of changedWords(child.id, old, child)) {
      progress[key] = at;
      changed = true;
    }
  }
  return changed ? { children, progress } : outbox;
}

/** Erster Abgleich nach dem Anmelden: alles auf dem Gerät gilt als geändert – mit den Zeiten,
 *  die die Daten selbst tragen (Kind: `updatedAt`, Wort: zuletzt gesehen). */
export function initialOutbox(children: readonly Child[]): Outbox {
  const outbox = emptyOutbox();
  for (const child of children) {
    outbox.children[child.id] = { at: child.updatedAt };
    for (const mode of MODES) {
      for (const language of LANGUAGES) {
        for (const [word, entry] of Object.entries(child[progressKey(mode)][language])) {
          outbox.progress[progressId(child.id, mode, language, word)] = entry.lastSeenAt;
        }
      }
    }
  }
  return outbox;
}

/**
 * Was hochgeladen wird: der aktuelle Stand zu allem im Postausgang. Kinder ohne Namen (B-97: noch
 * nicht gefragt) und ihr Lernstand warten, bis der Name da ist.
 */
export function buildPush(outbox: Outbox, children: readonly Child[]): Push {
  const push: Push = { children: [], progress: [] };
  for (const [id, pending] of Object.entries(outbox.children)) {
    const child = children.find((c) => c.id === id);
    if (child && child.name !== null) {
      push.children.push({
        id,
        name: child.name,
        data: settingsOf(child),
        created_at: child.createdAt,
        changed_at: pending.at,
        deleted_at: null,
      });
    } else if (!child && pending.deleted) {
      push.children.push({
        id,
        name: pending.deleted.name,
        data: {},
        created_at: pending.deleted.createdAt,
        changed_at: pending.at,
        deleted_at: pending.at,
      });
    }
  }
  for (const [key, at] of Object.entries(outbox.progress)) {
    const parsed = parseProgressId(key);
    if (!parsed) continue;
    const child = children.find((c) => c.id === parsed.child);
    if (!child || child.name === null) continue;
    const entry = child[progressKey(parsed.mode)][parsed.language][parsed.word];
    push.progress.push({
      child_id: parsed.child,
      mode: parsed.mode,
      language: parsed.language,
      word_id: parsed.word,
      box: entry?.box ?? 0,
      seen: entry?.seen ?? 0,
      last_seen_at: entry?.lastSeenAt ?? at,
      deleted: entry === undefined,
      changed_at: at,
    });
  }
  return push;
}

/** Nach dem Hochladen: aus dem Postausgang nehmen, was mit genau dieser Zeit hochgeladen wurde.
 *  Wartende (Kind ohne Namen) und inzwischen neu Geänderte bleiben. */
export function afterPush(outbox: Outbox, push: Push, sent: Outbox): Outbox {
  const children = { ...outbox.children };
  const progress = { ...outbox.progress };
  for (const row of push.children) {
    if (children[row.id]?.at === sent.children[row.id]?.at) delete children[row.id];
  }
  for (const row of push.progress) {
    const key = progressId(row.child_id, row.mode, row.language, row.word_id);
    if (progress[key] === sent.progress[key]) delete progress[key];
  }
  return { children, progress };
}

const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function validChild(row: RemoteChild): boolean {
  return isUuid(row.id) && typeof row.name === 'string' && isTime(row.changed_at);
}

function validProgress(row: RemoteProgress): boolean {
  return (
    typeof row.child_id === 'string' &&
    MODES.includes(row.mode) &&
    LANGUAGES.includes(row.language) &&
    typeof row.word_id === 'string' &&
    row.word_id !== '' &&
    isTime(row.changed_at)
  );
}

/** Zeitstempel ins Format der App (ISO mit Z), egal wie Postgres sie schreibt. */
const iso = (value: string) => new Date(value).toISOString();

export interface Applied {
  children: Child[];
  outbox: Outbox;
  changed: boolean;
}

/** Kind ohne Namen, ohne Lernstand und ohne Garten (frisch angelegt, noch nie gespielt). */
function blank(child: Child): boolean {
  const empty = (progress: Progress) =>
    Object.values(progress).every((e) => Object.keys(e).length === 0);
  return (
    child.name === null &&
    empty(child.progress) &&
    empty(child.listenProgress) &&
    child.garden.plants.length === 0
  );
}

/**
 * Übernimmt den Stand aus der Datenbank. Je Zeile gewinnt die neuere Änderung: steht im
 * Postausgang eine neuere vom Gerät, bleibt die lokale (und geht beim Hochladen hoch); sonst gilt
 * die aus der Datenbank, und der ältere Eintrag im Postausgang entfällt. Gelöschte Kinder
 * verschwinden, das letzte Kind bleibt aber immer; mehr als MAX_CHILDREN kommen nicht dazu.
 */
export function applyPull(children: readonly Child[], outbox: Outbox, pull: Pull): Applied {
  let list = children.map((c) => ({ ...c }));
  const pendingChildren = { ...outbox.children };
  const pendingProgress = { ...outbox.progress };
  let changed = false;

  for (const row of pull.children) {
    if (!validChild(row)) continue;
    const id = row.id.toLowerCase();
    const pending = pendingChildren[id];
    if (pending && !later(row.changed_at, pending.at)) continue; // Gerät ist neuer
    delete pendingChildren[id];
    const index = list.findIndex((c) => c.id === id);
    if (row.deleted_at !== null) {
      if (index >= 0 && list.length > 1) {
        list = list.filter((c) => c.id !== id);
        changed = true;
      }
      continue;
    }
    const local = index >= 0 ? list[index] : null;
    const data = sanitizeChild({
      ...(typeof row.data === 'object' && row.data !== null ? row.data : {}),
      name: row.name,
      progress: local?.progress ?? {},
      listenProgress: local?.listenProgress ?? {},
    });
    if (data.name === null) continue;
    if (local) {
      if (local.name === data.name && same(settingsOf(local), settingsOf(data))) continue;
      list[index] = { ...local, ...data, updatedAt: iso(row.changed_at) };
      changed = true;
    } else if (list.length < MAX_CHILDREN) {
      list.push({
        id,
        ...data,
        createdAt: isTime(row.created_at) ? iso(row.created_at) : iso(row.changed_at),
        updatedAt: iso(row.changed_at),
      });
      changed = true;
    }
  }

  for (const row of pull.progress) {
    if (!validProgress(row)) continue;
    const childId = row.child_id.toLowerCase();
    const key = progressId(childId, row.mode, row.language, row.word_id);
    const pending = pendingProgress[key];
    if (pending && !later(row.changed_at, pending)) continue;
    delete pendingProgress[key];
    const index = list.findIndex((c) => c.id === childId);
    if (index < 0) continue;
    const child = list[index];
    const field = progressKey(row.mode);
    const entries = child[field][row.language];
    const current = entries[row.word_id];
    let next: Record<string, WordProgress>;
    if (row.deleted) {
      if (current === undefined) continue;
      next = { ...entries };
      delete next[row.word_id];
    } else {
      const entry = sanitizeChild({
        progress: {
          [row.language]: {
            [row.word_id]: {
              box: row.box,
              seen: row.seen,
              lastSeenAt: isTime(row.last_seen_at) ? iso(row.last_seen_at) : '',
            },
          },
        },
      }).progress[row.language][row.word_id];
      if (!entry || sameEntry(current, entry)) continue;
      next = { ...entries, [row.word_id]: entry };
    }
    const progress: Progress = { ...child[field], [row.language]: next };
    list[index] = { ...child, [field]: progress };
    changed = true;
  }

  // B-123: Neues Gerät – das leere Kind ohne Namen (noch nie gespielt) fällt weg, sobald Kinder
  // aus der Datenbank da sind. Es wurde nie hochgeladen, es geht also nichts verloren.
  if (changed && list.some((c) => c.name !== null)) {
    const kept = list.filter((c) => !blank(c));
    if (kept.length > 0 && kept.length < list.length) list = kept;
  }

  return {
    children: changed ? list : [...children],
    outbox: { children: pendingChildren, progress: pendingProgress },
    changed,
  };
}
