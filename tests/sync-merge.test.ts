import { describe, expect, it } from 'vitest';
import { childDefaults, newChild, type Child } from '../src/storage';
import {
  afterPush,
  applyPull,
  buildPush,
  emptyOutbox,
  initialOutbox,
  progressId,
  recordChanges,
  settingsOf,
  type Pull,
  type RemoteChild,
} from '../src/sync/merge';

const T0 = '2026-11-20T08:00:00.000Z';
const T1 = '2026-11-21T08:00:00.000Z';
const T2 = '2026-11-22T08:00:00.000Z';
const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

function child(id: string, name: string | null, patch: Partial<Child> = {}): Child {
  return { ...newChild(new Date(T0), { ...childDefaults(), name }), id, ...patch };
}

const lina = child(ID_A, 'Lina', {
  progress: {
    en: { cat: { box: 2, seen: 3, lastSeenAt: T0 } },
    fr: {},
    ja: {},
  },
});

const remoteChild = (patch: Partial<RemoteChild> = {}): RemoteChild => ({
  id: ID_B,
  name: 'Mia',
  data: settingsOf({ ...childDefaults(), roundMin: 7 }),
  created_at: T0,
  changed_at: T1,
  deleted_at: null,
  ...patch,
});

const pull = (patch: Partial<Pull>): Pull => ({ now: T2, children: [], progress: [], ...patch });

describe('B-122 recordChanges', () => {
  it('merkt sich geänderte Einstellungen und Wörter mit der Zeit der Änderung', () => {
    const after = {
      ...lina,
      roundMin: 8,
      progress: { ...lina.progress, en: { cat: { box: 3, seen: 4, lastSeenAt: T1 } } },
    };
    const outbox = recordChanges(emptyOutbox(), [lina], [after], T2);
    expect(outbox.children).toEqual({ [ID_A]: { at: T2 } });
    expect(outbox.progress).toEqual({ [progressId(ID_A, 'speak', 'en', 'cat')]: T2 });
  });

  it('ein zurückgesetztes Wort und ein gelöschtes Kind werden Markierungen', () => {
    const mia = child(ID_B, 'Mia');
    const reset = { ...lina, progress: { en: {}, fr: {}, ja: {} } };
    const outbox = recordChanges(emptyOutbox(), [lina, mia], [reset], T2);
    expect(outbox.progress[progressId(ID_A, 'speak', 'en', 'cat')]).toBe(T2);
    expect(outbox.children[ID_B]).toEqual({ at: T2, deleted: { name: 'Mia', createdAt: T0 } });
    expect(outbox.children[ID_A]).toBeUndefined(); // nur der Lernstand hat sich geändert
  });

  it('ohne Änderung bleibt der Postausgang derselbe', () => {
    const outbox = emptyOutbox();
    expect(recordChanges(outbox, [lina], [{ ...lina }], T2)).toBe(outbox);
  });

  it('ein Kind ohne Namen, das gelöscht wird, braucht keine Markierung', () => {
    const unnamed = child(ID_B, null);
    const outbox = recordChanges(emptyOutbox(), [lina, unnamed], [lina], T2);
    expect(outbox.children[ID_B]).toBeUndefined();
  });
});

describe('B-122 buildPush / afterPush', () => {
  it('erster Abgleich: alle Kinder mit Namen und ihr Lernstand, mit den Zeiten der Daten', () => {
    const unnamed = child(ID_B, null, {
      progress: { en: { dog: { box: 1, seen: 1, lastSeenAt: T1 } }, fr: {}, ja: {} },
    });
    const push = buildPush(initialOutbox([lina, unnamed]), [lina, unnamed]);
    expect(push.children.map((c) => c.id)).toEqual([ID_A]);
    expect(push.children[0]).toMatchObject({ name: 'Lina', changed_at: T0, deleted_at: null });
    expect(push.children[0].data).not.toHaveProperty('progress');
    expect(push.children[0].data).not.toHaveProperty('name');
    expect(push.progress).toEqual([
      {
        child_id: ID_A,
        mode: 'speak',
        language: 'en',
        word_id: 'cat',
        box: 2,
        seen: 3,
        last_seen_at: T0,
        deleted: false,
        changed_at: T0,
      },
    ]);
  });

  it('Markierungen: gelöschtes Kind und zurückgesetztes Wort', () => {
    const outbox = {
      children: { [ID_B]: { at: T2, deleted: { name: 'Mia', createdAt: T0 } } },
      progress: { [progressId(ID_A, 'listen', 'fr', 'chat')]: T2 },
    };
    const push = buildPush(outbox, [lina]);
    expect(push.children).toEqual([
      { id: ID_B, name: 'Mia', data: {}, created_at: T0, changed_at: T2, deleted_at: T2 },
    ]);
    expect(push.progress[0]).toMatchObject({ word_id: 'chat', mode: 'listen', deleted: true });
  });

  it('nach dem Hochladen bleibt nur, was inzwischen neu geändert wurde oder warten muss', () => {
    const unnamed = child(ID_B, null);
    const sent = initialOutbox([lina, unnamed]);
    const push = buildPush(sent, [lina, unnamed]);
    const key = progressId(ID_A, 'speak', 'en', 'cat');
    const meanwhile = { ...sent, progress: { ...sent.progress, [key]: T2 } };
    const rest = afterPush(meanwhile, push, sent);
    expect(rest.progress).toEqual({ [key]: T2 });
    expect(Object.keys(rest.children)).toEqual([ID_B]); // ohne Namen: wartet
  });
});

describe('B-122 applyPull', () => {
  it('ein Kind aus der Datenbank kommt mit Einstellungen und Lernstand dazu', () => {
    const result = applyPull(
      [lina],
      emptyOutbox(),
      pull({
        children: [remoteChild()],
        progress: [
          {
            child_id: ID_B,
            mode: 'listen',
            language: 'fr',
            word_id: 'chat',
            box: 1,
            seen: 2,
            last_seen_at: '2026-11-21 08:00:00+00',
            deleted: false,
            changed_at: T1,
          },
        ],
      }),
    );
    expect(result.changed).toBe(true);
    const mia = result.children.find((c) => c.id === ID_B)!;
    expect(mia.name).toBe('Mia');
    expect(mia.roundMin).toBe(7);
    expect(mia.listenProgress.fr.chat).toEqual({ box: 1, seen: 2, lastSeenAt: T1 });
    expect(mia.createdAt).toBe(T0);
  });

  it('neuere Änderung gewinnt je Wort – egal von welchem Gerät', () => {
    const key = progressId(ID_A, 'speak', 'en', 'cat');
    const row = (changed_at: string) => ({
      child_id: ID_A,
      mode: 'speak' as const,
      language: 'en' as const,
      word_id: 'cat',
      box: 4,
      seen: 9,
      last_seen_at: changed_at,
      deleted: false,
      changed_at,
    });
    // Gerät hat eine neuere Änderung → bleibt
    const kept = applyPull(
      [lina],
      { children: {}, progress: { [key]: T2 } },
      pull({ progress: [row(T1)] }),
    );
    expect(kept.changed).toBe(false);
    expect(kept.outbox.progress[key]).toBe(T2);
    // Datenbank ist neuer → ersetzt, älterer Eintrag im Postausgang entfällt
    const taken = applyPull(
      [lina],
      { children: {}, progress: { [key]: T0 } },
      pull({ progress: [row(T1)] }),
    );
    expect(taken.children[0].progress.en.cat).toEqual({ box: 4, seen: 9, lastSeenAt: T1 });
    expect(taken.outbox.progress[key]).toBeUndefined();
  });

  it('Markierungen aus der Datenbank: Wort zurückgesetzt, Kind gelöscht (das letzte bleibt)', () => {
    const mia = child(ID_B, 'Mia');
    const result = applyPull(
      [lina, mia],
      emptyOutbox(),
      pull({
        children: [remoteChild({ deleted_at: T1 })],
        progress: [
          {
            child_id: ID_A,
            mode: 'speak',
            language: 'en',
            word_id: 'cat',
            box: 0,
            seen: 0,
            last_seen_at: T1,
            deleted: true,
            changed_at: T1,
          },
        ],
      }),
    );
    expect(result.children.map((c) => c.id)).toEqual([ID_A]);
    expect(result.children[0].progress.en).toEqual({});
    const last = applyPull(
      [mia],
      emptyOutbox(),
      pull({ children: [remoteChild({ deleted_at: T1 })] }),
    );
    expect(last.children.map((c) => c.id)).toEqual([ID_B]);
  });

  it('Einstellungen aus der Datenbank ersetzen ältere, Lernstand bleibt; Unsinn wird bereinigt', () => {
    const remote = remoteChild({
      id: ID_A,
      name: 'Lina',
      data: { roundMin: 99, brakeNew: false, enabledLanguages: ['xx'] },
    });
    const result = applyPull([lina], emptyOutbox(), pull({ children: [remote] }));
    const updated = result.children[0];
    expect(updated.brakeNew).toBe(false);
    expect(updated.roundMin).toBe(5); // ungültig → Standard
    expect(updated.progress.en.cat).toEqual(lina.progress.en.cat);
    expect(updated.updatedAt).toBe(T1);
  });

  it('B-117: Bedienung kommt aus der Datenbank, fehlt sie (ältere App), gilt Mitte', () => {
    expect(settingsOf({ ...childDefaults(), controls: 'edges' }).controls).toBe('edges');
    const edges = remoteChild({ id: ID_A, name: 'Lina', data: { controls: 'edges' } });
    expect(applyPull([lina], emptyOutbox(), pull({ children: [edges] })).children[0].controls).toBe(
      'edges',
    );
    const old = remoteChild({ id: ID_A, name: 'Lina', data: { roundMin: 6 } });
    expect(applyPull([lina], emptyOutbox(), pull({ children: [old] })).children[0].controls).toBe(
      'center',
    );
  });

  it('B-123 neues Gerät: das leere Kind ohne Namen fällt weg, wenn Kinder ankommen', () => {
    const blank = child(ID_A, null);
    const applied = applyPull([blank], emptyOutbox(), pull({ children: [remoteChild()] }));
    expect(applied.children.map((c) => c.name)).toEqual(['Mia']);
    // nichts angekommen: das leere Kind bleibt
    expect(applyPull([blank], emptyOutbox(), pull({})).children).toEqual([blank]);
    // ohne Namen, aber mit Lernstand (z. B. aus einer alten Version): bleibt
    const played = child(ID_A, null, { progress: lina.progress });
    const kept = applyPull([played], emptyOutbox(), pull({ children: [remoteChild()] }));
    expect(kept.children.map((c) => c.name)).toEqual([null, 'Mia']);
  });

  it('höchstens vier Kinder, ungültige Zeilen werden übergangen', () => {
    const four = [
      ID_A,
      ID_B,
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444',
    ].map((id, i) => child(id, `K${i}`));
    const result = applyPull(
      four,
      emptyOutbox(),
      pull({
        children: [
          remoteChild({ id: '55555555-5555-4555-8555-555555555555' }),
          remoteChild({ id: 'kaputt' }),
        ],
      }),
    );
    expect(result.changed).toBe(false);
    expect(result.children).toHaveLength(4);
  });
});
