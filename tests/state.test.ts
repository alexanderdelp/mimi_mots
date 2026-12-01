// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Flower } from '../src/data/flowers';
import { hasVocabulary } from '../src/data/vocabulary';
import { LANGUAGES, childDefaults, type ChildData } from '../src/storage';
import { vocabularyIds } from '../src/data/vocabulary';
import {
  activeWords,
  canToggleWord,
  gardenOn,
  isComplete,
  showGarden,
  canToggleLanguage,
  nextView,
  playableLanguages,
  reduce,
  TUTORIALS_ON,
  tutorialSeen,
  tutorialsOn,
  type AppEvent,
  type AppState,
  type ViewName,
} from '../src/state';
import { ONE_CHILD } from './test-store';
import { createStore as createRealStore } from '../src/state';
import { createStore, createStore as createStoreAt } from './test-store';
import { createSession } from '../src/scheduler';

/** Daten mit vollständiger Auswahl, damit Play erlaubt ist. */
const complete = () => {
  const data = childDefaults();
  data.name = 'Lina'; // B-97: ohne Namen führt kein Weg zum Start
  data.settings = { companion: 'mimi', language: 'en', mode: 'speak' };
  data.tutorialDone = true; // sonst endet „finish“ als Tutorial-Abbruch (B-87)
  return data;
};

const VIEWS: ViewName[] = ['start', 'round', 'end'];
const EVENTS: AppEvent[] = [{ type: 'play' }, { type: 'finish' }, { type: 'home' }];

describe('nextView', () => {
  it.each([
    ['start', 'play', 'round'],
    ['round', 'finish', 'end'],
    ['end', 'home', 'start'],
  ] as const)('%s + %s → %s', (from, type, to) => {
    expect(nextView(from, { type })).toBe(to);
  });

  it('ignoriert alle anderen Übergänge', () => {
    const allowed = new Set(['start:play', 'round:finish', 'end:home']);
    for (const view of VIEWS) {
      for (const event of EVENTS) {
        if (!allowed.has(`${view}:${event.type}`)) expect(nextView(view, event)).toBe(view);
      }
    }
  });

  it('Ausrichtung wechselt nie die Ansicht', () => {
    for (const view of VIEWS) {
      expect(nextView(view, { type: 'orientation', portrait: true })).toBe(view);
    }
  });
});

describe('reduce', () => {
  const base: AppState = {
    view: 'round',
    portrait: false,
    ...ONE_CHILD,
    data: childDefaults(),
    round: null,
  };

  it('setzt portrait, ohne Ansicht oder Daten zu ändern', () => {
    const next = reduce(base, { type: 'orientation', portrait: true });
    expect(next).toEqual({ ...base, portrait: true });
    expect(next.data).toBe(base.data);
  });

  it('gibt bei unveränderlichem Ereignis denselben State zurück', () => {
    expect(reduce(base, { type: 'play' })).toBe(base);
    expect(reduce(base, { type: 'orientation', portrait: false })).toBe(base);
  });
});

describe('createStore', () => {
  it('startet immer in der Startansicht', () => {
    expect(createStore(childDefaults()).getState().view).toBe('start');
  });

  it('übernimmt die anfängliche Ausrichtung', () => {
    expect(createStore(childDefaults(), true).getState().portrait).toBe(true);
  });

  it('benachrichtigt bei Änderungen mit neuem und altem State', () => {
    const store = createStore(complete());
    const listener = vi.fn();
    store.subscribe(listener);
    store.dispatch({ type: 'play' });
    expect(listener).toHaveBeenCalledTimes(1);
    const [state, previous] = listener.mock.calls[0];
    expect(previous.view).toBe('start');
    expect(state.view).toBe('round');
  });

  it('benachrichtigt nicht bei ignorierten Ereignissen', () => {
    const store = createStore(childDefaults());
    const listener = vi.fn();
    store.subscribe(listener);
    store.dispatch({ type: 'home' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('subscribe liefert eine Abmeldefunktion', () => {
    const store = createStore(complete());
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.dispatch({ type: 'play' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('kompletter Ablauf: start → round → end → start', () => {
    const store = createStore(complete());
    const seen = [store.getState().view];
    for (const type of ['play', 'finish', 'home'] as const) {
      store.dispatch({ type });
      seen.push(store.getState().view);
    }
    expect(seen).toEqual(['start', 'round', 'end', 'start']);
  });
});

describe('Auswahl (B-11)', () => {
  const startState = (): AppState => ({
    view: 'start',
    portrait: false,
    ...ONE_CHILD,
    data: childDefaults(),
    round: null,
  });

  it('isComplete braucht Begleiter, Sprache und Modus', () => {
    expect(isComplete(childDefaults().settings)).toBe(false);
    expect(isComplete(complete().settings)).toBe(true);
    expect(isComplete({ ...complete().settings, language: null })).toBe(false);
    expect(isComplete({ ...complete().settings, mode: null })).toBe(false);
  });

  it('Play ohne vollständige Auswahl wird ignoriert', () => {
    const state = startState();
    expect(reduce(state, { type: 'play' })).toBe(state);
  });

  it('select übernimmt einzelne Einstellungen, andere bleiben', () => {
    let state = startState();
    state = reduce(state, { type: 'select', settings: { companion: 'mots' } });
    state = reduce(state, { type: 'select', settings: { language: 'fr' } });
    expect(state.data.settings).toEqual({ companion: 'mots', language: 'fr', mode: 'speak' });
    expect(reduce(state, { type: 'play' }).view).toBe('round');
  });

  it('select ohne Änderung liefert denselben State', () => {
    const state = startState();
    expect(reduce(state, { type: 'select', settings: { mode: 'speak' } })).toBe(state);
  });

  it('select ändert die Daten nicht in-place', () => {
    const state = startState();
    const before = structuredClone(state.data);
    reduce(state, { type: 'select', settings: { companion: 'mimi' } });
    expect(state.data).toEqual(before);
  });

  it('select wirkt nur auf der Startansicht', () => {
    const state: AppState = {
      view: 'round',
      portrait: false,
      ...ONE_CHILD,
      data: complete(),
      round: null,
    };
    expect(reduce(state, { type: 'select', settings: { companion: 'mots' } })).toBe(state);
  });

  it('Store: Auswahl treffen, dann spielen', () => {
    const store = createStore(childDefaults());
    store.dispatch({ type: 'play' });
    expect(store.getState().view).toBe('start');
    store.dispatch({ type: 'select', settings: { companion: 'mimi', language: 'en' } });
    store.dispatch({ type: 'play' });
    expect(store.getState().view).toBe('round');
  });
});

describe('Lernrunde (B-21)', () => {
  const session = { history: ['apfel'], introduced: ['apfel'] };

  it('Play startet eine neue Runde ohne Wort', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    expect(store.getState().round).toEqual({
      session: { history: [], introduced: [] },
      wordId: null,
      revealed: false,
      expired: false,
    });
  });

  it('word setzt aktuelles Wort und Session', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    expect(store.getState().round).toEqual({
      session,
      wordId: 'apfel',
      revealed: false,
      expired: false,
    });
  });

  it('word wird außerhalb der Lernrunde ignoriert', () => {
    const store = createStore(complete());
    const before = store.getState();
    store.dispatch({ type: 'word', id: 'apfel', session });
    expect(store.getState()).toBe(before);
  });

  it('jede neue Runde beginnt mit leerer Session', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    store.dispatch({ type: 'finish' });
    store.dispatch({ type: 'home' });
    store.dispatch({ type: 'play' });
    expect(store.getState().round?.session.history).toEqual([]);
    expect(store.getState().round?.wordId).toBeNull();
  });

  it('Ausrichtung ändert das Wort nicht', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    store.dispatch({ type: 'orientation', portrait: true });
    store.dispatch({ type: 'orientation', portrait: false });
    expect(store.getState().round?.wordId).toBe('apfel');
  });
});

describe('Aufdecken (B-22)', () => {
  const session = { history: ['apfel'], introduced: ['apfel'] };
  const inRound = () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    return store;
  };

  it('reveal deckt das aktuelle Wort auf', () => {
    const store = inRound();
    store.dispatch({ type: 'reveal' });
    expect(store.getState().round?.revealed).toBe(true);
  });

  it('erneutes reveal ändert den State nicht', () => {
    const store = inRound();
    store.dispatch({ type: 'reveal' });
    const before = store.getState();
    store.dispatch({ type: 'reveal' });
    expect(store.getState()).toBe(before);
  });

  it('reveal ohne Wort oder außerhalb der Runde wird ignoriert', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'reveal' });
    expect(store.getState().round).toBeNull();
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'reveal' });
    expect(store.getState().round?.revealed).toBe(false);
  });

  it('ein neues Wort ist wieder verdeckt', () => {
    const store = inRound();
    store.dispatch({ type: 'reveal' });
    store.dispatch({ type: 'word', id: 'hund', session });
    expect(store.getState().round?.revealed).toBe(false);
  });
});

describe('Selbsteinschätzung (B-23)', () => {
  const AT = '2026-10-29T12:00:00.000Z';
  const session = { history: ['apfel'], introduced: ['apfel'] };
  const revealedRound = () => {
    const store = createStore(complete()); // Sprache: en
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    store.dispatch({ type: 'reveal' });
    return store;
  };

  it('„Wusste ich“ setzt Box 1 und seen 1 in der gewählten Sprache', () => {
    const store = revealedRound();
    store.dispatch({ type: 'rate', rating: 'known', at: AT });
    expect(store.getState().data.progress.en.apfel).toEqual({ box: 1, seen: 1, lastSeenAt: AT });
    expect(store.getState().data.progress.fr).toEqual({});
  });

  it('„Noch üben“ setzt Box 0', () => {
    const store = revealedRound();
    store.dispatch({ type: 'rate', rating: 'practice', at: AT });
    expect(store.getState().data.progress.en.apfel.box).toBe(0);
  });

  it('nach der Bewertung ist das Wort wieder verdeckt (kein doppeltes Bewerten)', () => {
    const store = revealedRound();
    store.dispatch({ type: 'rate', rating: 'known', at: AT });
    expect(store.getState().round?.revealed).toBe(false);
    const before = store.getState();
    store.dispatch({ type: 'rate', rating: 'known', at: AT });
    expect(store.getState()).toBe(before);
  });

  it('ohne Aufdecken wird nicht bewertet', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    const before = store.getState();
    store.dispatch({ type: 'rate', rating: 'known', at: AT });
    expect(store.getState()).toBe(before);
  });

  it('ändert die Daten nicht in-place', () => {
    const store = revealedRound();
    const data = store.getState().data;
    const snapshot = structuredClone(data);
    store.dispatch({ type: 'rate', rating: 'known', at: AT });
    expect(data).toEqual(snapshot);
    expect(store.getState().data).not.toBe(data);
  });
});

describe('Zeitablauf (B-40)', () => {
  const session = { history: ['apfel'], introduced: ['apfel'] };
  const inRound = () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    return store;
  };

  it('expire markiert die Runde als abgelaufen, sonst ändert sich nichts', () => {
    const store = inRound();
    const before = store.getState();
    store.dispatch({ type: 'expire' });
    const after = store.getState();
    expect(after.round?.expired).toBe(true);
    expect(after.view).toBe('round');
    expect(after.round?.wordId).toBe(before.round?.wordId);
    expect(after.data).toBe(before.data);
  });

  it('expire bleibt beim nächsten Wort erhalten', () => {
    const store = inRound();
    store.dispatch({ type: 'expire' });
    store.dispatch({ type: 'word', id: 'hund', session });
    expect(store.getState().round?.expired).toBe(true);
  });

  it('expire außerhalb der Runde oder doppelt ändert nichts', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'expire' });
    expect(store.getState().round).toBeNull();
    const inside = inRound();
    inside.dispatch({ type: 'expire' });
    const before = inside.getState();
    inside.dispatch({ type: 'expire' });
    expect(inside.getState()).toBe(before);
  });

  it('eine neue Runde beginnt nicht abgelaufen', () => {
    const store = inRound();
    store.dispatch({ type: 'expire' });
    store.dispatch({ type: 'finish' });
    store.dispatch({ type: 'home' });
    store.dispatch({ type: 'play' });
    expect(store.getState().round?.expired).toBe(false);
  });
});

describe('Rundenende (B-42)', () => {
  const AT = '2026-10-29T12:00:00.000Z';
  const session = { history: ['apfel'], introduced: ['apfel'] };
  const revealed = (expired: boolean) => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    if (expired) store.dispatch({ type: 'expire' });
    store.dispatch({ type: 'reveal' });
    return store;
  };

  it('nach Ablauf führt die Bewertung zum Abschluss und speichert den Lernstand', () => {
    const store = revealed(true);
    store.dispatch({ type: 'rate', rating: 'known', at: AT });
    expect(store.getState().view).toBe('end');
    expect(store.getState().data.progress.en.apfel).toEqual({ box: 1, seen: 1, lastSeenAt: AT });
  });

  it('ohne Ablauf bleibt die Bewertung in der Runde', () => {
    const store = revealed(false);
    store.dispatch({ type: 'rate', rating: 'practice', at: AT });
    expect(store.getState().view).toBe('round');
  });

  it('nach Ablauf ohne Aufdecken bewirkt eine Bewertung nichts', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'apfel', session });
    store.dispatch({ type: 'expire' });
    const before = store.getState();
    store.dispatch({ type: 'rate', rating: 'known', at: AT });
    expect(store.getState()).toBe(before);
  });
});

describe('Schlafende Begleiter (B-65)', () => {
  const TODAY = new Date(2026, 9, 30, 9, 0); // 30.10.2026, lokale Zeit
  let clock = TODAY;
  const now = () => clock;
  const rest = (sleeping: ('mimi' | 'mots')[], since: string | null = '2026-10-30') => {
    const data = complete();
    data.rest = { sleeping, since };
    return data;
  };
  const createStore = (data: ChildData) => createStoreAt(data, false, now);
  beforeEach(() => {
    clock = TODAY;
  });

  /** Spielt eine Runde mit der aktuellen Auswahl und beendet sie per [×]. */
  function playAndFinish(store: ReturnType<typeof createStore>) {
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'finish' });
  }

  it('Ende der Runde: Begleiter schläft, Abschluss zeigt ihn noch', () => {
    const store = createStore(complete());
    playAndFinish(store);
    const state = store.getState();
    expect(state.view).toBe('end');
    expect(state.data.rest).toEqual({
      sleeping: ['mimi'],
      since: '2026-10-30',
    });
    expect(state.data.settings.companion).toBe('mimi');
  });

  it('Ende per Zeitablauf verbraucht ebenso', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'hund', session: store.getState().round!.session });
    store.dispatch({ type: 'expire' });
    store.dispatch({ type: 'reveal' });
    store.dispatch({ type: 'rate', rating: 'known', at: '2026-10-29T10:00:00.000Z' });
    expect(store.getState().view).toBe('end');
    expect(store.getState().data.rest).toEqual({
      sleeping: ['mimi'],
      since: '2026-10-30',
    });
  });

  it('zurück zum Start: verbleibender Begleiter vorausgewählt, Sprache und Modus bleiben', () => {
    const store = createStore(complete());
    playAndFinish(store);
    store.dispatch({ type: 'home' });
    expect(store.getState().view).toBe('start');
    expect(store.getState().data.settings).toEqual({
      companion: 'mots',
      language: 'en',
      mode: 'speak',
    });
  });

  it('schlafender Begleiter ist nicht wählbar', () => {
    const store = createStore(rest(['mimi']));
    const before = store.getState();
    store.dispatch({ type: 'select', settings: { companion: 'mimi' } });
    expect(store.getState()).toBe(before);
  });

  it('AT-89.3: Modi verbrauchen sich nicht – nach einer Hörrunde geht auch wieder Hören', () => {
    const data = complete();
    data.settings.mode = 'listen';
    data.listenTutorialDone = true;
    const store = createStore(data);
    playAndFinish(store);
    store.dispatch({ type: 'home' });
    expect(store.getState().data.settings).toMatchObject({ companion: 'mots', mode: 'listen' });
    store.dispatch({ type: 'play' });
    expect(store.getState().view).toBe('round');
  });

  it('Play mit schlafendem Begleiter wird ignoriert', () => {
    const state: AppState = {
      view: 'start',
      portrait: false,
      ...ONE_CHILD,
      data: rest(['mimi']),
      round: null,
    };
    expect(reduce(state, { type: 'play' }, '2026-10-30')).toBe(state);
  });

  it('nach dem zweiten Begleiter folgt die Schlafseite', () => {
    const store = createStore(complete());
    playAndFinish(store);
    store.dispatch({ type: 'home' });
    playAndFinish(store);
    expect(store.getState().data.rest).toEqual({
      sleeping: ['mimi', 'mots'],
      since: '2026-10-30',
    });
    store.dispatch({ type: 'home' });
    expect(store.getState().view).toBe('sleep');
  });

  it('App-Start mit beiden schlafend → Schlafseite', () => {
    expect(createStore(rest(['mimi', 'mots'])).getState().view).toBe('sleep');
  });

  it('App-Start mit einem schlafend → Start mit Vorauswahl', () => {
    const state = createStore(rest(['mimi'])).getState();
    expect(state.view).toBe('start');
    expect(state.data.settings).toMatchObject({ companion: 'mots', mode: 'speak' });
  });

  it('AT-94.2: toggleSleep weckt im Elternbereich ein Tier und behält die Auswahl', () => {
    const data = rest(['mimi', 'mots']);
    data.settings = { companion: 'mots', language: 'fr', mode: 'listen' };
    const store = createStore(data);
    store.dispatch({ type: 'admin' });
    expect(store.getState().view).toBe('admin');
    store.dispatch({ type: 'toggleSleep', companion: 'mimi' });
    expect(store.getState().data.rest).toEqual({ sleeping: ['mots'], since: '2026-10-30' });
    store.dispatch({ type: 'toggleSleep', companion: 'mots' });
    expect(store.getState().view).toBe('admin');
    expect(store.getState().data.rest).toEqual({ sleeping: [], since: null });
    store.dispatch({ type: 'leave' });
    const state = store.getState();
    expect(state.view).toBe('start');
    expect(state.data.settings).toEqual({ companion: 'mots', language: 'fr', mode: 'listen' });
  });

  it('AT-94.2/94.3: toggleSleep legt hin (seit heute); beide schlafend → Schlafseite', () => {
    const store = createStore(rest([]));
    store.dispatch({ type: 'admin' });
    store.dispatch({ type: 'toggleSleep', companion: 'mots' });
    expect(store.getState().data.rest).toEqual({ sleeping: ['mots'], since: '2026-10-30' });
    store.dispatch({ type: 'toggleSleep', companion: 'mimi' });
    expect(store.getState().data.rest).toEqual({
      sleeping: ['mimi', 'mots'],
      since: '2026-10-30',
    });
    store.dispatch({ type: 'leave' });
    expect(store.getState().view).toBe('sleep');
  });

  it('AT-94.3: ein Tier hingelegt → Startseite, das andere vorgewählt', () => {
    const store = createStore(rest([]));
    store.dispatch({ type: 'admin' });
    store.dispatch({ type: 'toggleSleep', companion: 'mimi' });
    store.dispatch({ type: 'leave' });
    const state = store.getState();
    expect(state.view).toBe('start');
    expect(state.data.settings.companion).toBe('mots');
  });

  it('AT-94.4: Schlaf von einem früheren Tag gilt beim Umschalten als vorbei', () => {
    const store = createStore(rest([]));
    store.dispatch({ type: 'admin' });
    store.dispatch({ type: 'toggleSleep', companion: 'mimi' });
    clock = new Date(2026, 9, 31, 7, 0); // Elternbereich über Mitternacht offen
    store.dispatch({ type: 'toggleSleep', companion: 'mots' });
    expect(store.getState().data.rest).toEqual({ sleeping: ['mots'], since: '2026-10-31' });
  });

  it('toggleSleep wirkt nur im Elternbereich (nicht auf Schlaf- oder Startseite)', () => {
    for (const data of [rest(['mimi']), rest(['mimi', 'mots'])]) {
      const store = createStore(data);
      const before = store.getState();
      store.dispatch({ type: 'toggleSleep', companion: 'mimi' });
      expect(store.getState()).toBe(before);
    }
  });

  it('App-Start an einem späteren Tag: alle wach, Startseite', () => {
    clock = new Date(2026, 9, 31, 7, 0);
    const state = createStore(rest(['mimi', 'mots'], '2026-10-30')).getState();
    expect(state.view).toBe('start');
    expect(state.data.rest).toEqual({ sleeping: [], since: null });
  });

  it('am selben Tag bleibt es beim Schlaf, auch kurz vor Mitternacht', () => {
    clock = new Date(2026, 9, 30, 23, 59);
    expect(createStore(rest(['mimi', 'mots'])).getState().view).toBe('sleep');
  });

  it('App bleibt offen: Tageswechsel weckt beim Zurückholen (day)', () => {
    const store = createStore(rest(['mimi', 'mots']));
    store.dispatch({ type: 'day' });
    expect(store.getState().view).toBe('sleep');
    clock = new Date(2026, 9, 31, 0, 1);
    store.dispatch({ type: 'day' });
    expect(store.getState().view).toBe('welcome'); // B-97: wie ein neues Öffnen am Morgen
    expect(store.getState().data.rest.sleeping).toEqual([]);
  });

  it('Begleiter von gestern wacht auf, wenn heute der andere einschläft', () => {
    const store = createStore(rest(['mimi'], '2026-10-30'));
    clock = new Date(2026, 9, 31, 8, 0);
    store.dispatch({ type: 'play' }); // Mots (vorausgewählt) – App war offen
    store.dispatch({ type: 'finish' });
    expect(store.getState().data.rest).toEqual({
      sleeping: ['mots'],
      since: '2026-10-31',
    });
  });

  it('Schlaf ohne Datum gilt als alt', () => {
    expect(createStore(rest(['mimi', 'mots'], null)).getState().view).toBe('start');
  });
});

describe('Elternbereich (B-69)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });

  it('AT-99.1: leave führt zurück, woher man kam (Begrüßung oder Start)', () => {
    for (const from of ['welcome', 'start'] as const) {
      const admin = reduce(at(from), { type: 'admin' }, '2026-10-30');
      expect(admin.view).toBe('admin');
      expect(admin.adminFrom).toBe(from);
      const back = reduce(admin, { type: 'leave' }, '2026-10-30');
      expect(back.view).toBe(from);
      expect(back.adminFrom).toBeUndefined();
    }
  });

  it('erreichbar von Start- und Schlafseite, nicht aus Runde oder Abschluss', () => {
    expect(reduce(at('start'), { type: 'admin' }).view).toBe('admin');
    expect(reduce(at('sleep'), { type: 'admin' }).view).toBe('admin');
    expect(reduce(at('round'), { type: 'admin' }).view).toBe('round');
    expect(reduce(at('end'), { type: 'admin' }).view).toBe('end');
  });

  it('leave führt zur Schlafseite, wenn beide schlafen, sonst zum Start', () => {
    const asleep = complete();
    asleep.rest = { sleeping: ['mimi', 'mots'], since: '2026-10-30' };
    expect(reduce(at('admin', asleep), { type: 'leave' }, '2026-10-30').view).toBe('sleep');
    expect(reduce(at('admin'), { type: 'leave' }, '2026-10-30').view).toBe('start');
  });

  it('resetProgress leert nur die gewählte Sprache im gewählten Modus (B-89)', () => {
    const data = complete();
    const entry = { box: 3, seen: 4, lastSeenAt: '2026-10-29T10:00:00.000Z' };
    data.progress = { en: { apfel: entry }, fr: { hund: entry }, ja: { katze: entry } };
    data.listenProgress = { en: {}, fr: { maus: entry }, ja: {} };
    const next = reduce(at('admin', data), {
      type: 'resetProgress',
      language: 'fr',
      mode: 'speak',
    });
    expect(next.data.progress).toEqual({
      en: { apfel: entry },
      fr: {},
      ja: { katze: entry },
    });
    expect(next.data.listenProgress).toBe(data.listenProgress);
    expect(next.view).toBe('admin');
    const listen = reduce(at('admin', data), {
      type: 'resetProgress',
      language: 'fr',
      mode: 'listen',
    });
    expect(listen.data.listenProgress.fr).toEqual({});
    expect(listen.data.progress).toBe(data.progress);
  });

  it('resetProgress wirkt nur im Elternbereich', () => {
    const state = at('start');
    expect(reduce(state, { type: 'resetProgress', language: 'en', mode: 'speak' })).toBe(state);
  });
});

describe('Aktive Sprachen (B-73)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });

  it('Japanisch ist standardmäßig nicht wählbar und nicht spielbar', () => {
    const start = at('start');
    expect(reduce(start, { type: 'select', settings: { language: 'ja' } })).toBe(start);
    const ja = complete();
    ja.settings.language = 'ja';
    const state = at('start', ja);
    expect(reduce(state, { type: 'play' })).toBe(state);
  });

  it('AT-73.2: Elternbereich schaltet eine Sprache an und aus', () => {
    let state = at('admin');
    state = reduce(state, { type: 'toggleLanguage', language: 'ja' }); // ja hat Wörter (B-84)
    expect(state.data.enabledLanguages).toEqual(['en', 'fr', 'ja']);
    state = reduce(state, { type: 'toggleLanguage', language: 'en' });
    expect(state.data.enabledLanguages).toEqual(['fr', 'ja']);
  });

  it('AT-86.3: Sprache ohne Wörter lässt sich nicht einschalten', () => {
    const empty = LANGUAGES.find((l) => !hasVocabulary(l));
    if (!empty) return; // alle Sprachen haben Wörter
    const state = at('admin');
    expect(canToggleLanguage(state.data, empty)).toBe(false);
    expect(reduce(state, { type: 'toggleLanguage', language: empty })).toBe(state);
  });

  it('AT-86.4: die letzte Sprache mit Wörtern bleibt an, auch neben einer ohne Wörter', () => {
    const empty = LANGUAGES.find((l) => !hasVocabulary(l));
    if (!empty) return;
    const data = complete();
    data.enabledLanguages = ['fr', empty]; // z. B. aus alten Daten
    const state = at('admin', data);
    expect(canToggleLanguage(data, 'fr')).toBe(false);
    expect(reduce(state, { type: 'toggleLanguage', language: 'fr' })).toBe(state);
    // die ohne Wörter darf aus
    expect(
      reduce(state, { type: 'toggleLanguage', language: empty }).data.enabledLanguages,
    ).toEqual(['fr']);
  });

  it('AT-73.3: die letzte aktive Sprache bleibt an', () => {
    const data = complete();
    data.enabledLanguages = ['fr'];
    const state = at('admin', data);
    expect(reduce(state, { type: 'toggleLanguage', language: 'fr' })).toBe(state);
  });

  it('wirkt nur im Elternbereich', () => {
    const state = at('start');
    expect(reduce(state, { type: 'toggleLanguage', language: 'ja' })).toBe(state);
  });

  it('AT-73.4: gewählte Sprache ausgeschaltet → keine Wahl, bei nur einer aktiven → diese', () => {
    let state = at('admin'); // gewählt: en, aktiv: en, fr
    state = reduce(state, { type: 'toggleLanguage', language: 'ja' }); // ja hat Wörter (B-84)
    state = reduce(state, { type: 'toggleLanguage', language: 'en' });
    expect(reduce(state, { type: 'leave' }, '2026-10-30').data.settings.language).toBeNull();
    state = reduce(state, { type: 'toggleLanguage', language: 'ja' });
    expect(reduce(state, { type: 'leave' }, '2026-10-30').data.settings.language).toBe('fr');
  });
});

describe('Tutorial abbrechen (B-87)', () => {
  // B-132: Tutorials sind vorerst aus – diese Tests prüfen sie eingeschaltet
  beforeEach(() => {
    (globalThis as { __tutorials?: boolean }).__tutorials = true;
  });
  afterEach(() => {
    delete (globalThis as { __tutorials?: boolean }).__tutorials;
  });
  it('AT-87.1: Abbruch im Tutorial → Startseite, niemand schläft, Tutorial bleibt offen', () => {
    const data = complete();
    data.tutorialDone = false;
    const store = createStore(data);
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'finish' });
    const state = store.getState();
    expect(state.view).toBe('start');
    expect(state.round).toBeNull();
    expect(state.data.rest).toEqual({ sleeping: [], since: null });
    expect(state.data.tutorialDone).toBe(false);
  });

  it('AT-89.6: Hörrunde hat ihr eigenes Tutorial; Abbruch dort lässt es offen', () => {
    const data = complete(); // Sprech-Tutorial gesehen
    data.settings.mode = 'listen';
    const store = createStore(data);
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'finish' });
    expect(store.getState().view).toBe('start');
    expect(store.getState().data.listenTutorialDone).toBe(false);
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'tutorialDone' });
    expect(store.getState().data).toMatchObject({ tutorialDone: true, listenTutorialDone: true });
  });

  it('AT-89.6/AT-108.2: toggleTutorial schaltet nur das Tutorial des Modus an und wieder aus', () => {
    const data = complete();
    data.listenTutorialDone = true;
    const admin: AppState = { view: 'admin', portrait: false, ...ONE_CHILD, data, round: null };
    const listen = reduce(admin, { type: 'toggleTutorial', mode: 'listen' });
    expect(listen.data).toMatchObject({ tutorialDone: true, listenTutorialDone: false });
    const speak = reduce(admin, { type: 'toggleTutorial', mode: 'speak' });
    expect(speak.data).toMatchObject({ tutorialDone: false, listenTutorialDone: true });
    const back = reduce(listen, { type: 'toggleTutorial', mode: 'listen' });
    expect(back.data).toMatchObject({ tutorialDone: true, listenTutorialDone: true });
  });
});

describe('Lernstand je Modus (B-89)', () => {
  it('AT-89.5: Bewertungen der Hörrunde landen in listenProgress', () => {
    const data = complete();
    data.settings.mode = 'listen';
    data.listenTutorialDone = true;
    const store = createStore(data);
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'word', id: 'hund', session: store.getState().round!.session });
    store.dispatch({ type: 'reveal' });
    store.dispatch({ type: 'rate', rating: 'known', at: '2026-10-30T10:00:00.000Z' });
    const { progress, listenProgress } = store.getState().data;
    expect(listenProgress.en.hund).toMatchObject({ box: 1, seen: 1 });
    expect(progress.en).toEqual({});
  });

  it('nach dem Tutorial endet die Runde wie gewohnt mit Abschluss und Schlaf', () => {
    const store = createStore(complete());
    store.dispatch({ type: 'play' });
    store.dispatch({ type: 'finish' });
    expect(store.getState().view).toBe('end');
    expect(store.getState().data.rest.sleeping).toEqual(['mimi']);
  });
});

describe('Tutorial (B-74)', () => {
  // B-132: Tutorials sind vorerst aus – diese Tests prüfen sie eingeschaltet
  beforeEach(() => {
    (globalThis as { __tutorials?: boolean }).__tutorials = true;
  });
  afterEach(() => {
    delete (globalThis as { __tutorials?: boolean }).__tutorials;
  });
  const at = (view: ViewName, tutorialDone: boolean): AppState => {
    const data = complete();
    data.tutorialDone = tutorialDone;
    return { view, portrait: false, ...ONE_CHILD, data, round: null };
  };

  it('tutorialDone nur in der Runde, toggleTutorial nur im Elternbereich', () => {
    expect(reduce(at('round', false), { type: 'tutorialDone' }).data.tutorialDone).toBe(true);
    const start = at('start', false);
    expect(reduce(start, { type: 'tutorialDone' })).toBe(start);
    expect(
      reduce(at('admin', true), { type: 'toggleTutorial', mode: 'speak' }).data.tutorialDone,
    ).toBe(false);
    const round = at('round', true);
    expect(reduce(round, { type: 'toggleTutorial', mode: 'speak' })).toBe(round);
  });
});

describe('Bremse für neue Wörter (B-82)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });

  it('AT-82.2: toggleBrake schaltet im Elternbereich um, sonst nicht', () => {
    const admin = at('admin');
    expect(admin.data.brakeNew).toBe(true);
    const off = reduce(admin, { type: 'toggleBrake' });
    expect(off.data.brakeNew).toBe(false);
    expect(reduce(off, { type: 'toggleBrake' }).data.brakeNew).toBe(true);
    const start = at('start');
    expect(reduce(start, { type: 'toggleBrake' })).toBe(start);
  });
});

describe('Rundendauer (B-93)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });

  it('AT-93.1: roundMin stellt im Elternbereich 3 bis 10 Minuten ein, sonst nichts', () => {
    const admin = at('admin');
    expect(admin.data.roundMin).toBe(5);
    expect(reduce(admin, { type: 'roundMin', minutes: 3 }).data.roundMin).toBe(3);
    expect(reduce(admin, { type: 'roundMin', minutes: 10 }).data.roundMin).toBe(10);
    for (const bad of [2, 11, 4.5]) {
      expect(reduce(admin, { type: 'roundMin', minutes: bad })).toBe(admin);
    }
    expect(reduce(admin, { type: 'roundMin', minutes: 5 })).toBe(admin); // unverändert
    const start = at('start');
    expect(reduce(start, { type: 'roundMin', minutes: 3 })).toBe(start);
  });
});

describe('Wörter ein-/ausschalten (B-88)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });
  const toggle = (state: AppState, id: string, language: 'en' | 'fr' = 'en') =>
    reduce(state, { type: 'toggleWord', language, id });

  it('AT-88.1: toggleWord schaltet im Elternbereich aus und wieder ein, nur in dieser Sprache', () => {
    const off = toggle(toggle(at('admin'), 'katze'), 'hund');
    expect(off.data.disabledWords).toEqual({ en: ['katze', 'hund'], fr: [], ja: [] });
    expect(activeWords(off.data, 'en').map((w) => w.id)).not.toContain('hund');
    expect(activeWords(off.data, 'fr').map((w) => w.id)).toContain('hund');
    expect(toggle(off, 'hund').data.disabledWords.en).toEqual(['katze']);
  });

  it('AT-88.1: Lernstand bleibt beim Ausschalten erhalten', () => {
    const data = complete();
    data.progress.en = { hund: { box: 3, seen: 4, lastSeenAt: '2026-10-29T10:00:00.000Z' } };
    const off = toggle(at('admin', data), 'hund');
    expect(off.data.progress).toEqual(data.progress);
  });

  it('nur im Elternbereich und nur für Wörter des Wortschatzes', () => {
    const start = at('start');
    expect(toggle(start, 'hund')).toBe(start);
    const admin = at('admin');
    expect(toggle(admin, 'gibtsnicht')).toBe(admin);
  });

  it('AT-88.3: das letzte eingeschaltete Wort lässt sich nicht ausschalten', () => {
    const [last, ...rest] = vocabularyIds('en');
    const data = complete();
    data.disabledWords.en = rest;
    const admin = at('admin', data);
    expect(canToggleWord(data, 'en', last)).toBe(false);
    expect(toggle(admin, last)).toBe(admin);
    expect(canToggleWord(data, 'en', rest[0])).toBe(true);
    expect(toggle(admin, rest[0]).data.disabledWords.en).toEqual(rest.slice(1));
  });
});

describe('Spielbare Sprachen (B-81/B-84)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });

  it('nur eingeschaltet und mit Wortschatz', () => {
    const data = complete();
    data.enabledLanguages = ['en', 'fr', 'ja'];
    const expected = LANGUAGES.filter((l) => hasVocabulary(l));
    expect(playableLanguages(data)).toEqual(expected);
    data.enabledLanguages = ['fr'];
    expect(playableLanguages(data)).toEqual(['fr']);
  });

  it('eine Sprache ohne Wortschatz ist nicht wählbar', () => {
    const empty = LANGUAGES.find((l) => !hasVocabulary(l));
    if (!empty) return; // alle Sprachen haben Wörter
    const start = at('start');
    start.data.enabledLanguages = [...LANGUAGES];
    expect(reduce(start, { type: 'select', settings: { language: empty } })).toBe(start);
  });
});

describe('Begrüßung (B-97)', () => {
  const TODAY = new Date(2026, 9, 30, 9, 0);
  const at = (view: ViewName, data: ChildData = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });
  const unnamed = () => ({ ...complete(), name: null });
  const asleep = (data: ChildData) => ({
    ...data,
    rest: { sleeping: ['mimi', 'mots'] as ('mimi' | 'mots')[], since: '2026-10-30' },
  });

  it('AT-97.1/97.2: beim Öffnen zuerst die Begrüßung – mit und ohne Namen', () => {
    expect(createRealStore(childDefaults(), false, () => TODAY).getState().view).toBe('welcome');
    expect(createRealStore(complete(), false, () => TODAY).getState().view).toBe('welcome');
  });

  it('AT-97.3: schlafen beide, kommt die Schlafseite – auch ohne Namen', () => {
    const store = createRealStore(asleep(unnamed()), false, () => TODAY);
    expect(store.getState().view).toBe('sleep');
  });

  it('AT-97.1: Name eingeben – aufgeräumt gespeichert, Ansicht bleibt die Begrüßung', () => {
    const store = createRealStore(unnamed(), false, () => TODAY);
    store.dispatch({ type: 'name', name: '  Lina   Marie ' });
    expect(store.getState().view).toBe('welcome');
    expect(store.getState().data.name).toBe('Lina Marie');
  });

  it('AT-97.1: leerer Name und Name außerhalb der Begrüßung werden ignoriert', () => {
    const state = at('welcome', unnamed());
    expect(reduce(state, { type: 'name', name: '   ' })).toBe(state);
    expect(reduce(at('start'), { type: 'name', name: 'Tom' }).data.name).toBe('Lina');
  });

  it('AT-97.1: Name wird auf 16 Zeichen gekürzt', () => {
    const next = reduce(at('welcome', unnamed()), { type: 'name', name: 'Maximilian-Josefine' });
    expect(next.data.name).toBe('Maximilian-Josef');
  });

  it('AT-97.2: „Weiter“ führt nur mit Namen zur Auswahl', () => {
    expect(reduce(at('welcome'), { type: 'enter' }).view).toBe('start');
    expect(reduce(at('welcome', unnamed()), { type: 'enter' }).view).toBe('welcome');
    expect(reduce(at('start'), { type: 'enter' }).view).toBe('start');
  });

  it('AT-97.4: nach der Runde Start bzw. Schlafseite, nie die Begrüßung', () => {
    expect(reduce(at('end'), { type: 'home' }, '2026-10-30').view).toBe('start');
    const both = asleep(complete());
    expect(reduce(at('end', both), { type: 'home' }, '2026-10-30').view).toBe('sleep');
    // auch wenn die Runde über Mitternacht ging
    expect(reduce(at('end', both), { type: 'home' }, '2026-10-31').view).toBe('start');
  });

  it('AT-97.3: Elternbereich verlassen ohne Namen → Namensfrage, sonst Start', () => {
    expect(reduce(at('admin', unnamed()), { type: 'leave' }, '2026-10-30').view).toBe('welcome');
    expect(reduce(at('admin'), { type: 'leave' }, '2026-10-30').view).toBe('start');
    const both = asleep(unnamed());
    expect(reduce(at('admin', both), { type: 'leave' }, '2026-10-30').view).toBe('sleep');
  });

  it('AT-97.3: neuer Tag auf der Schlafseite → Begrüßung; auf der Begrüßung wachen alle auf', () => {
    expect(reduce(at('sleep', asleep(complete())), { type: 'day' }, '2026-10-31').view).toBe(
      'welcome',
    );
    const next = reduce(
      at('welcome', { ...complete(), rest: { sleeping: ['mimi'], since: '2026-10-30' } }),
      { type: 'day' },
      '2026-10-31',
    );
    expect(next.view).toBe('welcome');
    expect(next.data.rest).toEqual({ sleeping: [], since: null });
  });

  it('AT-97.8: Elternbereich auch von der Begrüßung', () => {
    expect(reduce(at('welcome'), { type: 'admin' }).view).toBe('admin');
    expect(reduce(at('welcome', unnamed()), { type: 'admin' }).view).toBe('admin');
  });
});

describe('Wörter per Ziehen in eine Stufe legen (B-106)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });
  const AT = '2026-11-08T09:00:00.000Z';
  const entry = { box: 3, seen: 4, lastSeenAt: '2026-10-29T10:00:00.000Z' };
  const move = (
    state: AppState,
    id: string,
    box: number | null,
    mode: 'speak' | 'listen' = 'speak',
    language: 'en' | 'fr' = 'en',
  ) => reduce(state, { type: 'moveWord', language, mode, id, box, at: AT });
  const withHund = () => {
    const data = complete();
    data.progress.en = { hund: entry };
    data.listenProgress.en = { hund: entry };
    data.progress.fr = { hund: entry };
    return data;
  };

  it('AT-106.1: Stufe wechselt, seen und lastSeenAt bleiben', () => {
    const next = move(at('admin', withHund()), 'hund', 1);
    expect(next.data.progress.en.hund).toEqual({ ...entry, box: 1 });
    expect(next.data.listenProgress.en.hund).toEqual(entry);
    expect(next.data.progress.fr.hund).toEqual(entry);
  });

  it('AT-106.2: neues Wort bekommt einen Eintrag mit seen 0 und dem Zeitpunkt', () => {
    const next = move(at('admin'), 'katze', 2);
    expect(next.data.progress.en.katze).toEqual({ box: 2, seen: 0, lastSeenAt: AT });
  });

  it('AT-106.3: „Neu“ löscht den Lernstand nur in diesem Modus und dieser Sprache', () => {
    const next = move(at('admin', withHund()), 'hund', null, 'listen');
    expect(next.data.listenProgress.en).toEqual({});
    expect(next.data.progress.en.hund).toEqual(entry);
    expect(next.data.progress.fr.hund).toEqual(entry);
  });

  it('AT-106.4: ein ausgeschaltetes Wort bleibt beim Verschieben aus', () => {
    const data = withHund();
    data.disabledWords.en = ['hund'];
    const next = move(at('admin', data), 'hund', 0);
    expect(next.data.progress.en.hund.box).toBe(0);
    expect(next.data.disabledWords.en).toEqual(['hund']);
  });

  it('AT-106.5: gleiche Zeile, falsche Stufe, fremdes Wort oder andere Ansicht ändern nichts', () => {
    const admin = at('admin', withHund());
    expect(move(admin, 'hund', 3)).toBe(admin);
    expect(move(admin, 'katze', null)).toBe(admin);
    for (const bad of [-1, 5, 1.5]) expect(move(admin, 'hund', bad)).toBe(admin);
    expect(move(admin, 'gibtsnicht', 1)).toBe(admin);
    const start = at('start', withHund());
    expect(move(start, 'hund', 1)).toBe(start);
  });
});

describe('Samen freigeben (B-109)', () => {
  const at = (view: ViewName, data = complete()): AppState => ({
    view,
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });
  const toggle = (state: AppState, flower: Flower) =>
    reduce(state, { type: 'toggleFlower', flower });

  it('AT-109.2: schaltet im Elternbereich aus und wieder an, Reihenfolge bleibt', () => {
    const off = toggle(at('admin'), 'peony');
    expect(off.data.enabledFlowers).toEqual(['sunflower', 'clematis', 'poinsettia', 'snowstar']);
    expect(toggle(off, 'peony').data.enabledFlowers).toEqual([
      'sunflower',
      'peony',
      'clematis',
      'poinsettia',
      'snowstar',
    ]);
  });

  it('AT-114.5: auch der letzte lässt sich ausschalten (Garten aus)', () => {
    const data = complete();
    data.enabledFlowers = ['clematis'];
    expect(toggle(at('admin', data), 'clematis').data.enabledFlowers).toEqual([]);
  });

  it('nur im Elternbereich', () => {
    const start = at('start');
    expect(toggle(start, 'peony')).toBe(start);
  });
});

describe('Garten (B-112)', () => {
  const AT = '2026-11-08T10:00:00.000Z';
  const roundAt = (data = complete(), expired = true): AppState => ({
    view: 'round',
    portrait: false,
    ...ONE_CHILD,
    data,
    round: { session: createSession(), wordId: 'dog', revealed: true, expired },
  });
  const rate = (state: AppState) =>
    reduce(state, { type: 'rate', rating: 'known', at: AT }, '2026-11-08');
  const growing = (rounds: number, need: number) => {
    const data = complete();
    data.garden = { plants: [{ flower: 'peony', stage: 1 }], rounds, need };
    return data;
  };

  it('AT-112.1: abgeschlossen ohne Samen → Abschluss, dann Samenwahl; Einpflanzen, dann Start', () => {
    const end = rate(roundAt());
    expect(end.view).toBe('end');
    expect(end.harvest).toBe('choose');
    const seed = reduce(end, { type: 'home' });
    expect(seed.view).toBe('seed');
    expect(reduce(seed, { type: 'home' })).toBe(seed); // erst einpflanzen
    const planted = reduce(seed, { type: 'plant', flower: 'clematis', at: AT });
    expect(planted.data.garden.plants).toEqual([{ flower: 'clematis', stage: 1 }]);
    expect(reduce(planted, { type: 'plant', flower: 'peony', at: AT })).toBe(planted);
    const home = reduce(planted, { type: 'home' });
    expect(home.view).toBe('start');
    expect(home.harvest).toBeNull();
  });

  it('AT-112.1: nur freigegebene Samen lassen sich pflanzen', () => {
    const data = complete();
    data.enabledFlowers = ['sunflower'];
    const seed: AppState = {
      view: 'seed',
      portrait: false,
      ...ONE_CHILD,
      data,
      round: null,
      harvest: 'choose',
    };
    expect(reduce(seed, { type: 'plant', flower: 'peony', at: AT })).toBe(seed);
  });

  it('AT-112.2: Abbruch per [×] zählt nicht und führt nicht zur Samenwahl', () => {
    const aborted = reduce(roundAt(complete(), false), { type: 'finish' }, '2026-11-08');
    expect(aborted.view).toBe('end');
    expect(aborted.harvest).toBeNull();
    expect(reduce(aborted, { type: 'home' }).view).toBe('start');
    const growingAborted = reduce(roundAt(growing(2, 3), true), { type: 'finish' }, '2026-11-08');
    expect(growingAborted.data.garden.rounds).toBe(2);
  });

  it('AT-112.4: zählt abgeschlossene Runden und wächst bei `need`', () => {
    const counted = rate(roundAt(growing(1, 3)));
    expect(counted.harvest).toBeNull();
    expect(counted.data.garden.rounds).toBe(2);
    expect(reduce(counted, { type: 'home' }).view).toBe('start');
    const grew = rate(roundAt(growing(2, 3)));
    expect(grew.harvest).toBe('grew');
    expect(grew.data.garden.plants[0].stage).toBe(2);
    expect(reduce(grew, { type: 'home' }).view).toBe('start');
  });

  it('AT-112.3: Garten nur mit Pflanze, zurück zur Start- bzw. Schlafseite', () => {
    const start: AppState = {
      view: 'start',
      portrait: false,
      ...ONE_CHILD,
      data: complete(),
      round: null,
    };
    expect(reduce(start, { type: 'garden' })).toBe(start);
    const withPlant = { ...start, data: growing(0, 3) };
    const garden = reduce(withPlant, { type: 'garden' });
    expect(garden.view).toBe('garden');
    expect(reduce(garden, { type: 'home' }).view).toBe('start');
    const sleeping = growing(0, 3);
    sleeping.rest = { sleeping: ['mimi', 'mots'], since: '2026-11-08' };
    const fromSleep = reduce(
      { view: 'sleep', portrait: false, ...ONE_CHILD, data: sleeping, round: null },
      { type: 'garden' },
      '2026-11-08',
    );
    expect(fromSleep.view).toBe('garden');
    expect(reduce(fromSleep, { type: 'home' }, '2026-11-08').view).toBe('sleep');
  });
});

describe('Reiter „Samen“ (B-114)', () => {
  const AT = '2026-11-14T10:00:00.000Z';
  const withGarden = (
    garden: ChildData['garden'],
    enabledFlowers?: ChildData['enabledFlowers'],
  ) => {
    const data = complete();
    data.garden = garden;
    if (enabledFlowers) data.enabledFlowers = enabledFlowers;
    return data;
  };
  const admin = (data: ChildData): AppState => ({
    view: 'admin',
    portrait: false,
    ...ONE_CHILD,
    data,
    round: null,
  });

  it('AT-114.2–114.4: Samen, Stufe und Runden nur im Elternbereich einstellbar', () => {
    const empty = admin(withGarden({ plants: [], rounds: 0, need: 3 }));
    const planted = reduce(empty, { type: 'gardenFlower', flower: 'peony', at: AT });
    expect(planted.data.garden.plants).toEqual([{ flower: 'peony', stage: 1 }]);
    const staged = reduce(planted, { type: 'gardenStage', stage: 3 });
    expect(staged.data.garden.plants[0].stage).toBe(3);
    const need = staged.data.garden.need;
    const counted = reduce(staged, { type: 'gardenRounds', rounds: need - 1 });
    expect(counted.data.garden.rounds).toBe(need - 1);
    expect(reduce(counted, { type: 'gardenRounds', rounds: need })).toBe(counted);
    const start: AppState = { ...empty, view: 'start' };
    expect(reduce(start, { type: 'gardenFlower', flower: 'peony', at: AT })).toBe(start);
  });

  it('AT-114.5: Garten aus – kein Wachstum, keine Samenwahl, kein Garten-Button, nichts einstellbar', () => {
    const data = withGarden({ plants: [{ flower: 'peony', stage: 1 }], rounds: 2, need: 3 }, []);
    expect(gardenOn(data)).toBe(false);
    expect(showGarden(data)).toBe(false);
    const round: AppState = {
      view: 'round',
      portrait: false,
      ...ONE_CHILD,
      data,
      round: { session: createSession(), wordId: 'dog', revealed: true, expired: true },
    };
    const end = reduce(round, { type: 'rate', rating: 'known', at: AT }, '2026-11-14');
    expect(end.view).toBe('end');
    expect(end.harvest).toBeNull();
    expect(end.data.garden).toEqual(data.garden);
    const start: AppState = { view: 'start', portrait: false, ...ONE_CHILD, data, round: null };
    expect(reduce(start, { type: 'garden' })).toBe(start);
    const off = admin(data);
    expect(reduce(off, { type: 'gardenStage', stage: 4 })).toBe(off);
    const on = reduce(off, { type: 'toggleFlower', flower: 'sunflower' });
    expect(showGarden(on.data)).toBe(true);
  });

  it('AT-114.5: ohne Samen keine Samenwahl nach einer abgeschlossenen Runde', () => {
    const data = withGarden({ plants: [], rounds: 0, need: 3 }, []);
    const round: AppState = {
      view: 'round',
      portrait: false,
      ...ONE_CHILD,
      data,
      round: { session: createSession(), wordId: 'dog', revealed: true, expired: true },
    };
    const end = reduce(round, { type: 'rate', rating: 'known', at: AT }, '2026-11-14');
    expect(reduce(end, { type: 'home' }).view).toBe('start');
  });
});

describe('B-132 Tutorials vorerst aus', () => {
  it('AT-132.1: aus – auch ein neues Kind gilt als fertig, gespeicherte Werte bleiben', () => {
    expect(TUTORIALS_ON).toBe(false);
    expect(tutorialsOn()).toBe(false);
    const fresh = childDefaults();
    expect(fresh.tutorialDone).toBe(false); // gespeichert bleibt „noch nicht gesehen“
    expect(tutorialSeen(fresh)).toBe(true);
    expect(tutorialSeen({ ...fresh, settings: { ...fresh.settings, mode: 'listen' } })).toBe(true);
  });

  it('AT-132.1: eingeschaltet (später, B-116) gelten die gespeicherten Werte wieder', () => {
    (globalThis as { __tutorials?: boolean }).__tutorials = true;
    try {
      const fresh = childDefaults();
      expect(tutorialSeen(fresh)).toBe(false);
      expect(tutorialSeen({ ...fresh, tutorialDone: true })).toBe(true);
    } finally {
      delete (globalThis as { __tutorials?: boolean }).__tutorials;
    }
  });
});
