// Elternbereich (B-69): erreichbar nur über verstecktes Halten des App-Icons auf Start- und
// Schlafseite. B-90 (Entwurf B): Er öffnet mit einer Übersicht – oben die Kinder, darunter je
// Bereich eine Karte mit dem Stand des gewählten Kinds; ein Tipp öffnet die Einzelheiten, „Zurück“
// führt zur Übersicht. Bereiche (früher Reiter, B-83/B-114):
// „Wörter“ (früher „Sprachen“) – Lernstand je Modus (B-89) und Sprache nach Stufe ansehen,
// zurücksetzen, Sprache ein-/ausschalten, Wörter per Tipp auf ihr Emoji ein-/ausschalten (B-88)
// und per Ziehen in eine andere Stufe legen (B-106); „Garten“ (früher „Samen“, B-114) –
// freigegebene Samen (B-109), aktueller Samen, Stufe und Fortschritt; „Runde“ – Rundendauer
// (B-93/B-100) und Bremse für neue Wörter (B-82); „Begleiter“ – Tiere einzeln wecken/hinlegen
// (B-94), Tutorials an/aus (B-108); „System“ (früher „Gerät“, B-127) – Version (B-98) und Offline (B-120); „Kinder“ (B-90) –
// Kind wählen, anlegen, umbenennen und löschen (mit Sicherheitsabfrage). Auf jeder Einzelseite
// steht rechts oben, für welches Kind sie gilt. Avatare nur klein auf den Kinderkacheln
// (Begleiter des Kinds). B-100: Bedienelemente der Einstellungen rechts in einer festen Spalte.
import { createAppHeader } from '../components/app-header';
import { COMPANIONS, COMPANION_NAMES, avatarUrl } from '../components/avatar';
import { createChoiceGroup, createChoiceTile, type ChoiceTile } from '../components/choice-tile';
import { icon, roundButton } from '../components/icons';
import { isDesk, isParentPath } from '../desk';
import { getSync } from '../sync';
import { createWordTable } from './admin-table';
import { syncRow, syncSummary } from './admin-sync';
import { FLOWERS, FLOWER_NAMES, FLOWER_STAGES, flowerUrl, type Flower } from '../data/flowers';
import { BLOOM, MAX_PLANTS, PLANTED, canPlant, currentPlant } from '../garden';
import { LANGUAGE_INFO, flagUrl } from '../data/languages';
import { MODE_INFO } from '../data/modes';
import { vocabulary } from '../data/vocabulary';
import type { Language } from '../data/words';
import {
  canAddChild,
  canToggleLanguage,
  canToggleWord,
  childrenOf,
  gardenOn,
  nameProblem,
  progressKey,
  tutorialsOn,
  type Store,
} from '../state';
import {
  LANGUAGES,
  CONTROLS,
  MAX_BOX,
  MAX_CHILDREN,
  MODES,
  NAME_MAX,
  ROUND_MIN_HIGHEST,
  ROUND_MIN_LOWEST,
  type Controls,
  type Mode,
  type Progress,
} from '../storage';
import { copyText } from '../components/copy-text';
import { enableDragMove } from '../components/drag-move';
import { newId } from '../uuid';
import { VERSION_LABEL } from '../version';
import { offlineLabel, readOfflineInfo } from '../offline';
import { activateUpdate, checkForUpdate } from '../pwa-update';
import { mountUpdateHinweis } from '../update-hinweis';
import type { ViewHandle } from './view';

/** Zeilen der Übersicht: noch nie dran (null), dann Stufe 0 (noch üben) bis 4 (sicher). */
// B-119: kleinere Emojis, wenn die Stufen sonst nicht ins Feld passen (wie „Meine Wörter“)
// Untergrenze aus dem CSS (--word-min: iPad 44 px, iPhone 20 px)
const WORD_SIZES = [40, 36, 32, 28, 26, 24, 22, 20];

const LEVELS: readonly (number | null)[] = [
  null,
  ...Array.from({ length: MAX_BOX + 1 }, (_, i) => i),
];

/** B-123: Eintrag im Auswahlfeld der Tabelle, z. B. „Stufe 0 – noch üben“. */
function levelOption(level: number | null): string {
  const [title, hint] = levelLabel(level);
  return hint ? `${title} – ${hint}` : title;
}

function levelLabel(level: number | null): [string, string] {
  if (level === null) return ['Neu', 'noch nicht dran'];
  if (level === 0) return ['Stufe 0', 'noch üben'];
  if (level === MAX_BOX) return [`Stufe ${level}`, 'sicher'];
  return [`Stufe ${level}`, ''];
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Textbutton im Elternbereich: weiß mit Rahmen, wie die Kacheln (einheitlich, ohne Füllung). */
function textButton(label: string): HTMLButtonElement {
  const button = el('button', 'text-button text-button--secondary', label);
  button.type = 'button';
  return button;
}

/** Wörter des Wortschatzes (B-84) nach Stufe; Wörter ohne Lernstand sind „Neu“. */
export function wordsByLevel(progress: Progress, language: Language) {
  const entries = progress[language];
  const words = vocabulary(language);
  return new Map(
    LEVELS.map((level) => [level, words.filter((w) => (entries[w.id]?.box ?? null) === level)]),
  );
}

/** B-90: Bereiche des Elternbereichs – je eine Karte in der Übersicht (Reihenfolge = Karten). */
// B-127: Reihenfolge Wörter, Runde, Begleiter, Garten, Kinder, System („Gerät“ heißt jetzt „System“).
// B-117: „Runde“ heißt jetzt „Lernrunde“ (mit der Bedienung geht es um mehr als die Dauer).
type Section = 'woerter' | 'runde' | 'begleiter' | 'garten' | 'kinder' | 'system';
const SECTIONS: readonly [Section, string, string][] = [
  ['woerter', 'Wörter', '💬'],
  ['runde', 'Lernrunde', '🎒'],
  ['begleiter', 'Begleiter', '🐱'],
  ['garten', 'Garten', '🌻'],
  ['kinder', 'Kinder', '👧'],
  ['system', 'System', '📲'],
];
const SECTION_TITLE = Object.fromEntries(SECTIONS.map(([s, t]) => [s, t])) as Record<
  Section,
  string
>;

/** B-117: Namen der Bedienungen im Elternbereich. */
const CONTROL_NAMES: Record<Controls, string> = { center: 'Mitte', edges: 'Ränder' };

/** B-90: Hinweise auf der Seite „Kinder“. */
export const CHILD_HINTS = {
  taken: 'Den Namen gibt es schon.',
  full: `Höchstens ${MAX_CHILDREN} Kinder.`,
  unnamed: 'Erst braucht jedes Kind einen Namen.',
} as const;

/** B-90: Namensfeld wie auf der Begrüßung (gleiche Länge, keine Autokorrektur). */
function nameInput(label: string, value = ''): HTMLInputElement {
  const input = el('input', 'admin__name-input');
  input.type = 'text';
  input.maxLength = NAME_MAX;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.value = value;
  input.setAttribute('autocapitalize', 'words');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('aria-label', label);
  input.enterKeyHint = 'done';
  return input;
}

/** B-114: Namen der Stufen – nur für den Screenreader (aria-valuetext). */
const STAGE_NAMES = ['Samen', 'eingepflanzt', 'Keimling', 'Pflanze', 'Knospe', 'Blüte'];

interface Slider {
  el: HTMLElement;
  /** Wert, Grenzen und Sperre setzen – nicht, während gerade gezogen wird. */
  set(value: number, min: number, max: number, disabled?: boolean): void;
}

/** B-100/B-114: Schieberegler (natives range, rastet je Schritt ein), rechts der Wert in fester
 *  Breite – Text oder Bild (`show`). Das Element bleibt bestehen (render setzt nur den Wert), damit
 *  ein Neu-Rendern das Ziehen nicht unterbricht; gespeichert wird bei `change` (Loslassen, Taste). */
function createSlider(
  label: string,
  valueClass: string,
  show: (value: number) => { node: Node | string; text: string },
  onCommit: (value: number) => void,
): Slider {
  const range = document.createElement('input');
  range.type = 'range';
  range.className = 'admin__range';
  range.step = '1';
  range.setAttribute('aria-label', label);
  const value = el('span', valueClass);
  const track = el('div', 'admin__track');
  track.append(range);
  const slider = el('div', 'admin__slider');
  slider.append(track, value);
  let sliding = false; // Wert gezogen, aber noch nicht gespeichert
  const display = (v: number) => {
    const min = Number(range.min);
    const span = Number(range.max) - min;
    range.style.setProperty('--fill', String(span > 0 ? (v - min) / span : 0));
    const { node, text } = show(v);
    range.setAttribute('aria-valuetext', text);
    value.replaceChildren(node);
  };
  range.addEventListener('input', () => {
    sliding = true;
    display(Number(range.value));
  });
  range.addEventListener('change', () => {
    sliding = false;
    onCommit(Number(range.value));
  });
  return {
    el: slider,
    set(v, min, max, disabled = false) {
      if (sliding) return;
      range.min = String(min);
      range.max = String(max);
      track.style.setProperty('--steps', String(Math.max(1, max - min)));
      if (range.value !== String(v)) range.value = String(v);
      range.disabled = disabled;
      slider.dataset.disabled = String(disabled);
      display(v);
    },
  };
}

/** Bild am Ende eines Reglers (Samen, Stufe); je Adresse einmal, damit nichts flackert. */
const pictures = new Map<string, HTMLImageElement>();
function picture(src: string): HTMLImageElement {
  let image = pictures.get(src);
  if (!image) {
    image = Object.assign(el('img', 'admin__picture'), { src, alt: '', draggable: false });
    pictures.set(src, image);
  }
  return image;
}

/** Zeile einer Einstellungsseite (Runde, Begleiter, System, Garten): Titel und kurze Erklärung links, Bedienelement rechts in der
 *  festen Spalte (B-100). */
function settingRow(title: string, hint: string | null, button: HTMLElement): HTMLElement {
  const row = el('section', 'admin__setting');
  const label = el('div', 'admin__label');
  label.append(el('span', 'admin__title', title));
  if (hint) label.append(el('span', 'admin__hint', hint)); // B-128: manche Zeilen ohne Erklärung
  row.append(label, button);
  return row;
}

/** Zeile „Version“ (B-98): einzeilig ohne Erklärung, damit die Seite auch auf kleinen Bildschirmen passt.
 *  B-99: daneben ein schlichter Kopier-Button (zwei Rechtecke, kein lila Rundbutton) für
 *  Supportfragen; nach dem Kopieren zeigt er kurz einen Haken. Der Text ist zusätzlich markierbar. */
function versionRow(): HTMLElement {
  const row = el('section', 'admin__setting admin__setting--version');
  const value = el('span', 'admin__version');
  const text = el('span', 'admin__version-text', VERSION_LABEL);
  const copy = el('button', 'admin__copy');
  copy.type = 'button';
  copy.setAttribute('aria-label', 'Version kopieren');
  const copyIcon = icon('copy');
  const doneIcon = icon('check');
  doneIcon.style.display = 'none';
  copy.append(copyIcon, doneIcon);
  let reset: ReturnType<typeof setTimeout> | undefined;
  copy.addEventListener('click', async () => {
    if (!(await copyText(VERSION_LABEL))) return;
    copyIcon.style.display = 'none';
    doneIcon.style.display = '';
    copy.setAttribute('aria-label', 'Kopiert');
    clearTimeout(reset);
    reset = setTimeout(() => {
      copyIcon.style.display = '';
      doneIcon.style.display = 'none';
      copy.setAttribute('aria-label', 'Version kopieren');
    }, 1500);
  });
  value.append(text, copy);
  row.append(el('span', 'admin__title', 'Version'), value);
  return row;
}

/** Zeile „Offline“ (B-120): ob die App ohne Internet startet, z. B. „Bereit · 236 Dateien“. Wird
 *  jede Sekunde neu gelesen, damit man auf dem iPad sieht, wie das Laden vorankommt. */
function offlineRow(onLabel?: (label: string) => void): { el: HTMLElement; stop(): void } {
  const row = el('section', 'admin__setting admin__setting--offline');
  const value = el('span', 'admin__offline');
  const text = el('span', 'admin__offline-text', '…');
  // B-128: Knopf, sobald eine neue Version fertig geladen ist und wartet
  const updateButton = el('button', 'admin__update', 'Aktualisieren');
  updateButton.type = 'button';
  updateButton.hidden = true;
  updateButton.addEventListener('click', () => {
    updateButton.disabled = true;
    void activateUpdate(); // lädt neu, sobald die neue Version übernommen hat (spätestens nach 2,5 s)
  });
  value.append(text, updateButton);
  row.append(el('span', 'admin__title', 'Installation'), value); // B-128: früher „Offline“
  void checkForUpdate();
  let stopped = false;
  const update = async () => {
    const info = await readOfflineInfo();
    if (stopped) return;
    updateButton.hidden = !info.waiting;
    const label = offlineLabel(info);
    if (text.textContent === label) return;
    text.textContent = label;
    onLabel?.(label); // B-90: auch die Karte „System“
  };
  void update();
  const timer = setInterval(() => void update(), 1000);
  return {
    el: row,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

export function renderAdmin(store: Store): ViewHandle {
  let language: Language = store.getState().data.settings.language ?? 'en';
  let mode: Mode = store.getState().data.settings.mode ?? 'speak';
  let confirming = false;
  // B-123: am PC (Maus) Seitenleiste statt Übersicht – immer ein Bereich offen, Wörter als Tabelle
  const desk = isDesk();
  // B-123: über /eltern auf einem neuen Gerät (nur das Kind ohne Namen) gleich zur Anmeldung
  const fresh = () => {
    const children = childrenOf(store.getState());
    return children.length === 1 && children[0].name === null;
  };
  const firstSection: Section | null =
    isParentPath(location.pathname) && fresh() ? 'system' : desk ? 'woerter' : null;
  /** B-90: offene Einzelseite; null = Übersicht mit den Karten (nicht am PC). */
  let section: Section | null = firstSection;
  const open = (next: Section | null) => {
    if (desk && next === null) return;
    section = next;
    confirming = false;
    childAction = null;
    render();
  };

  const view = el('main', 'view view--admin');
  view.dataset.view = 'admin';

  // B-86: Zurück-Button – auf einer Einzelseite zur Übersicht (B-90), sonst zur Start- bzw.
  // Schlafseite
  const home = roundButton('Zurück', 'home', 'home-button admin__home');
  home.addEventListener('click', () => {
    if (section && !desk) open(null);
    else store.dispatch({ type: 'leave' });
  });

  // B-89: Lernstand je Modus – gleiche Symbole wie auf der Startseite
  const modes = createChoiceGroup<Mode>(
    'Lernstand',
    MODES.map((m) => ({
      value: m,
      label: MODE_INFO[m].name,
      content: [icon(MODE_INFO[m].icon, 'mode-icon')],
    })),
    mode,
    (value) => {
      mode = value;
      confirming = false;
      render();
    },
  );
  modes.el.classList.add('admin__modes');

  const languages = createChoiceGroup<Language>(
    'Sprache',
    LANGUAGES.map((l) => ({
      value: l,
      label: LANGUAGE_INFO[l].name,
      content: [
        Object.assign(el('img', 'admin__flag'), { src: flagUrl(l), alt: '', draggable: false }),
      ],
    })),
    language,
    (value) => {
      language = value;
      confirming = false;
      render();
    },
  );
  languages.el.classList.add('admin__languages');

  const actions = el('div', 'admin__actions');
  const levels = el('div', 'admin__levels');

  // B-90: Kopfleiste – links Zurück und der Name der Seite, rechts das Kind, für das sie gilt
  const sectionTitle = el('h2', 'admin__section-title');
  const headerStart = el('div', 'admin__header-start');
  headerStart.append(home, sectionTitle);
  const forChild = el('span', 'app-header__name admin__for');

  // Seite „Kinder“ (B-90)
  let childAction: { kind: 'rename' | 'delete'; id: string; problem?: string } | null = null;
  const childList = el('div', 'admin__children');
  const addInput = nameInput('Name des neuen Kinds');
  addInput.placeholder = 'Name';
  const addButton = textButton('Kind anlegen');
  addButton.type = 'submit';
  const addHint = el('p', 'admin__child-hint');
  addHint.setAttribute('role', 'status');
  const addForm = el('form', 'admin__add-child');
  addForm.append(addInput, addButton, addHint);
  const updateAdd = () => {
    const children = childrenOf(store.getState());
    const allowed = canAddChild(children);
    const problem = nameProblem(children, addInput.value);
    addInput.disabled = !allowed;
    addButton.disabled = !allowed || problem !== null;
    addHint.textContent = !allowed
      ? children.length >= MAX_CHILDREN
        ? CHILD_HINTS.full
        : CHILD_HINTS.unnamed
      : problem === 'taken'
        ? CHILD_HINTS.taken
        : '';
  };
  addInput.addEventListener('input', updateAdd);
  addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (addButton.disabled) return;
    const name = addInput.value;
    addInput.value = '';
    addInput.blur();
    const before = store.getState().children.length;
    store.dispatch({ type: 'addChild', id: newId(), name, at: new Date().toISOString() });
    if (store.getState().children.length === before) addInput.value = name; // abgelehnt
    updateAdd();
  });
  const childrenPanelBody = el('div', 'admin__kids');

  const renderChildren = () => {
    const state = store.getState();
    const children = childrenOf(state);
    const rows = children.map((child) => {
      const row = el('section', 'admin__child');
      row.dataset.childId = child.id;
      const label = child.name ?? 'Ohne Namen';
      const tile = createChoiceTile({
        content: [el('span', 'admin__brake-label', label)],
        selected: child.id === state.childId,
        onSelect: () => store.dispatch({ type: 'pickChild', id: child.id }),
      });
      tile.el.classList.add('admin__child-tile');
      const action = childAction?.id === child.id ? childAction : null;
      if (action?.kind === 'delete') {
        row.dataset.confirming = 'true';
        const question = el(
          'p',
          'admin__question',
          `${label} löschen? Lernstand und Garten sind dann weg.`,
        );
        const yes = textButton('Ja, löschen');
        const no = textButton('Abbrechen');
        yes.addEventListener('click', () => {
          childAction = null;
          store.dispatch({ type: 'deleteChild', id: child.id });
          render();
        });
        no.addEventListener('click', () => {
          childAction = null;
          render();
        });
        row.append(question, yes, no);
        if (desk) queueMicrotask(() => yes.focus()); // B-123: Enter bestätigt, Esc bricht ab
        return row;
      }
      if (action?.kind === 'rename') {
        const form = el('form', 'admin__rename');
        const input = nameInput(`Neuer Name für ${label}`, child.name ?? '');
        const save = textButton('Speichern');
        save.type = 'submit';
        const cancel = textButton('Abbrechen');
        const hint = el('p', 'admin__child-hint');
        hint.setAttribute('role', 'status');
        const check = () => {
          const problem = nameProblem(children, input.value, child.id);
          save.disabled = problem !== null;
          hint.textContent = problem === 'taken' ? CHILD_HINTS.taken : '';
        };
        input.addEventListener('input', check);
        check();
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (save.disabled) return;
          childAction = null;
          input.blur();
          store.dispatch({ type: 'renameChild', id: child.id, name: input.value });
          render();
        });
        cancel.addEventListener('click', () => {
          childAction = null;
          render();
        });
        form.append(input, save, cancel, hint);
        row.append(tile.el, form);
        queueMicrotask(() => input.focus());
        return row;
      }
      const rename = textButton('Umbenennen');
      rename.addEventListener('click', () => {
        childAction = { kind: 'rename', id: child.id };
        render();
      });
      const remove = textButton('Löschen');
      remove.disabled = children.length < 2; // das letzte Kind bleibt
      remove.addEventListener('click', () => {
        childAction = { kind: 'delete', id: child.id };
        render();
      });
      row.append(tile.el, rename, remove);
      return row;
    });
    childList.replaceChildren(...rows);
    updateAdd();
  };

  // Seiten „Begleiter“ und „Runde“ (früher „Sonstiges“)
  // B-94: jedes Tier einzeln – Auswahlkachel wie „Bremsen“ (ohne Avatare); seit B-128 gewählt = wach
  const sleepers = new Map(
    COMPANIONS.map((c) => {
      const tile = createChoiceTile({
        content: [el('span', 'admin__brake-label', COMPANION_NAMES[c])],
        onSelect: () => store.dispatch({ type: 'toggleSleep', companion: c }),
      });
      tile.el.classList.add('admin__sleeper');
      return [c, tile] as const;
    }),
  );
  const sleep = el('div', 'admin__sleep');
  sleep.append(...[...sleepers.values()].map((tile) => tile.el));
  // B-74/B-89: Tutorial je Modus; B-108: Schalter wie „Bremsen“ – markiert = kommt beim nächsten Mal.
  // B-109: beide in einer Zeile („Sprechen“, „Hören“ wie „Mimi“, „Mots“), damit „Samen“ Platz hat
  const tutorials = Object.fromEntries(
    MODES.map((m) => {
      const name = MODE_INFO[m].name;
      const tile = createChoiceTile({
        content: [el('span', 'admin__brake-label', name)],
        label: `Tutorial ${name.toLowerCase()}`,
        // B-132: vorerst aus – ausgegraut, nicht wählbar
        disabled: !tutorialsOn(),
        onSelect: () => store.dispatch({ type: 'toggleTutorial', mode: m }),
      });
      tile.el.classList.add('admin__sleeper', 'admin__tutorial');
      return [m, tile];
    }),
  ) as Record<Mode, ChoiceTile>;
  const tutorialPair = el('div', 'admin__sleep');
  tutorialPair.append(tutorials.speak.el, tutorials.listen.el);
  // B-109: Samen, die zur Verfügung stehen – Kacheln mit dem Samenbild, markiert = freigegeben;
  // seit B-114 auf eigener Seite („Garten“), alle aus = Garten aus. Den Namen hört nur der Screenreader.
  const flowerTiles = new Map(
    FLOWERS.map((f) => {
      const seed = Object.assign(el('img', 'admin__seed'), {
        src: flowerUrl(f, 'seed'),
        alt: '',
        draggable: false,
      });
      const tile = createChoiceTile({
        content: [seed],
        label: FLOWER_NAMES[f],
        onSelect: () => store.dispatch({ type: 'toggleFlower', flower: f }),
      });
      tile.el.classList.add('admin__flower');
      return [f, tile] as const;
    }),
  );
  const seeds = el('div', 'admin__seeds');
  seeds.append(...[...flowerTiles.values()].map((tile) => tile.el));
  // B-82/B-86: Schalter als Auswahlkachel wie bei Begleiter und Sprache – an = lila gerahmt
  const brake = createChoiceTile({
    content: [el('span', 'admin__brake-label', 'Bremsen')],
    onSelect: () => store.dispatch({ type: 'toggleBrake' }),
  });
  brake.el.classList.add('admin__brake');
  // B-117: Bedienung der Lernrunde – zwei Kacheln wie „Mimi“/„Mots“, genau eine ist gewählt
  const controlTiles = new Map(
    CONTROLS.map((c) => {
      const tile = createChoiceTile({
        content: [el('span', 'admin__brake-label', CONTROL_NAMES[c])],
        label: `Bedienung ${CONTROL_NAMES[c]}`,
        onSelect: () => store.dispatch({ type: 'controls', controls: c }),
      });
      tile.el.classList.add('admin__sleeper', 'admin__control');
      return [c, tile] as const;
    }),
  );
  const controlPair = el('div', 'admin__sleep');
  controlPair.setAttribute('role', 'group');
  controlPair.setAttribute('aria-label', 'Bedienung');
  controlPair.append(...[...controlTiles.values()].map((tile) => tile.el));
  // B-93/B-100: Rundendauer als Schieberegler (3 bis 10 Minuten)
  const duration = createSlider(
    'Rundendauer',
    'admin__minutes',
    (value) => ({ node: `${value} Min.`, text: `${value} Minuten` }),
    (minutes) => store.dispatch({ type: 'roundMin', minutes }),
  );

  // Seite „Garten“ (B-114, seit B-124 für alle Blumen): oben alle Blumen des Gartens – ein Tipp
  // wählt eine (zu Beginn die zuletzt gepflanzte), „+“ fügt eine blühende hinzu. Die Regler darunter
  // gelten für die gewählte: Sorte (0 = entfernen), Stufe; der Fortschritt nur für die letzte,
  // solange sie wächst.
  let plantIndex: number | null = null; // null = die zuletzt gepflanzte
  const selectedIndex = (): number | null => {
    const count = store.getState().data.garden.plants.length;
    if (count === 0) return null;
    return plantIndex !== null && plantIndex < count ? plantIndex : count - 1;
  };
  const selectedPlant = () => {
    const index = selectedIndex();
    return index === null ? null : store.getState().data.garden.plants[index];
  };
  const plantStrip = el('div', 'admin__plants');
  plantStrip.setAttribute('role', 'group');
  plantStrip.setAttribute('aria-label', 'Blumen im Garten');
  const addPlantButton = el('button', 'admin__add-plant', '+');
  addPlantButton.type = 'button';
  addPlantButton.setAttribute('aria-label', 'Blume hinzufügen');
  addPlantButton.addEventListener('click', () => {
    const { data } = store.getState();
    const before = data.garden;
    // neue Blume steht vor der wachsenden bzw. am Ende – sie ist danach gewählt
    plantIndex = canPlant(before) ? before.plants.length : before.plants.length - 1;
    store.dispatch({ type: 'gardenAdd', flower: data.enabledFlowers[0] ?? FLOWERS[0] });
  });
  const removePlantButton = textButton('Blume entfernen');
  removePlantButton.addEventListener('click', () => {
    const index = selectedIndex();
    if (index === null) return;
    plantIndex = null;
    store.dispatch({ type: 'gardenRemove', index });
  });
  const plantsControl = el('div', 'admin__plants-control');
  plantsControl.append(plantStrip, removePlantButton);
  const renderPlants = (off: boolean) => {
    const { plants } = store.getState().data.garden;
    const selected = selectedIndex();
    const tiles = plants.map((p, i) => {
      const tile = el('button', 'admin__plant');
      tile.type = 'button';
      tile.dataset.flower = p.flower;
      tile.dataset.stage = FLOWER_STAGES[p.stage];
      tile.setAttribute(
        'aria-label',
        `${i + 1}. ${FLOWER_NAMES[p.flower]}, ${STAGE_NAMES[p.stage]}`,
      );
      tile.setAttribute('aria-pressed', String(i === selected));
      tile.disabled = off;
      tile.append(picture(flowerUrl(p.flower, FLOWER_STAGES[p.stage])).cloneNode());
      tile.addEventListener('click', () => {
        plantIndex = i;
        render();
      });
      return tile;
    });
    addPlantButton.disabled = off || plants.length >= MAX_PLANTS;
    removePlantButton.disabled = off || selected === null;
    plantStrip.replaceChildren(...tiles, addPlantButton);
    plantStrip.dataset.count = String(plants.length);
  };
  const currentFlower = createSlider(
    'Blume',
    'admin__picture-value',
    (value) => {
      const flower = FLOWERS[value - 1];
      return flower
        ? { node: picture(flowerUrl(flower, 'seed')), text: FLOWER_NAMES[flower] }
        : { node: '–', text: 'keine Blume' };
    },
    (value) => {
      const index = selectedIndex();
      const flower = FLOWERS[value - 1] ?? null;
      if (index === null) {
        // leerer Garten: einpflanzen (B-114)
        store.dispatch({ type: 'gardenFlower', flower, at: new Date().toISOString() });
      } else if (flower === null) {
        plantIndex = null;
        store.dispatch({ type: 'gardenRemove', index });
      } else {
        store.dispatch({ type: 'gardenPlantFlower', index, flower });
      }
    },
  );
  const currentStage = createSlider(
    'Stufe',
    'admin__picture-value',
    (value) => {
      const plant = selectedPlant();
      if (!plant) return { node: '–', text: 'keine Pflanze' };
      return {
        node: picture(flowerUrl(plant.flower, FLOWER_STAGES[value])),
        text: STAGE_NAMES[value],
      };
    },
    (stage) => {
      const index = selectedIndex();
      if (index !== null) store.dispatch({ type: 'gardenPlantStage', index, stage });
    },
  );
  const currentRounds = createSlider(
    'Fortschritt',
    'admin__minutes admin__rounds',
    (value) => {
      const { garden } = store.getState().data;
      // keine Pflanze, Blüte oder eine frühere Blume markiert (B-124)
      if (canPlant(garden) || selectedIndex() !== garden.plants.length - 1) {
        return { node: '–', text: 'wächst nicht' };
      }
      return { node: `${value} von ${garden.need}`, text: `${value} von ${garden.need} Runden` };
    },
    (rounds) => store.dispatch({ type: 'gardenRounds', rounds }),
  );
  const plantsRow = settingRow(
    'Blumen',
    'Tippen markiert eine Blume. „+“ fügt eine blühende hinzu.',
    plantsControl,
  );
  plantsRow.classList.add('admin__setting--plants');
  // B-126: fünf Samen – die Kacheln brauchen die Breite der Zeile wie „Blumen“
  const seedsRow = settingRow(
    'Samen',
    'Markiert = steht zur Wahl. Keiner markiert = kein Garten.',
    seeds,
  );
  seedsRow.classList.add('admin__setting--seeds');
  const seedsPanel = el('div', 'admin__other admin__garden');
  seedsPanel.append(
    seedsRow,
    plantsRow,
    // eingerückt: gelten für die unter „Blumen“ markierte Blume
    ...[
      // B-128: kürzer – „Blumentyp“ und „Stufe“ ohne Erklärung
      settingRow('Blumentyp', null, currentFlower.el),
      settingRow('Stufe', null, currentStage.el),
      settingRow('Fortschritt', 'Runden bis zur nächsten Stufe', currentRounds.el),
    ].map((row) => {
      row.classList.add('admin__setting--sub');
      return row;
    }),
  );

  // B-90: „Sonstiges“ aufgeteilt in Runde, Begleiter und Gerät (B-127: System)
  let offlineText = '…';
  const offline = offlineRow((label) => {
    offlineText = label;
    if (section === null) renderCards();
  });
  const roundSettings = el('div', 'admin__other');
  roundSettings.append(
    settingRow('Rundendauer', 'Gilt fürs Sprechen und fürs Hören.', duration.el),
    settingRow(
      'Neue Wörter bremsen',
      'Stehen 6 oder mehr Wörter auf „noch üben“, kommen keine neuen dazu.',
      brake.el,
    ),
    settingRow('Bedienung', 'Ränder: Knöpfe links und rechts, für zwei Hände.', controlPair),
  );
  const companionSettings = el('div', 'admin__other');
  companionSettings.append(
    // B-128: „Wach“ statt „Schlafen“ – markiert = wach
    settingRow('Wach', null, sleep),
    settingRow(
      'Tutorial',
      tutorialsOn() ? 'Markiert = kommt beim nächsten Mal' : 'Vorerst ausgeschaltet',
      tutorialPair,
    ),
  );
  const deviceSettings = el('div', 'admin__other');
  // B-98: Stand der installierten App (Version · Commit · Build-Datum)
  // B-128: Reihenfolge Account, Installation, Version (Account folgt unten als erste Zeile)
  deviceSettings.append(offline.el, versionRow());
  // B-122: Anmelden und Abgleich mit der Datenbank
  const sync = getSync();
  const backup = sync ? syncRow(sync) : null;
  if (backup) deviceSettings.prepend(backup.el);
  const unsubscribeSync = sync?.subscribe(() => {
    if (section === null) renderCards();
  });

  // B-90: Übersicht – oben die Kinder (gewähltes markiert, „+“ legt eins an), darunter die Karten
  const kidBar = el('div', 'admin__kidbar');
  const addKid = el('button', 'admin__add-kid', '+');
  addKid.type = 'button';
  addKid.setAttribute('aria-label', 'Neues Kind');
  addKid.addEventListener('click', () => {
    open('kinder');
    addInput.focus();
  });
  const renderKidBar = () => {
    const state = store.getState();
    const children = childrenOf(state);
    const tiles = children.map((child) => {
      const name = child.name ?? 'Ohne Namen';
      const face = Object.assign(el('img', 'admin__kid-face'), {
        src: avatarUrl(child.settings.companion ?? 'mimi', 'ruhig'),
        alt: '',
        draggable: false,
      });
      const tile = createChoiceTile({
        content: [face, el('span', 'admin__kid-name', name)],
        label: name,
        selected: child.id === state.childId,
        onSelect: () => store.dispatch({ type: 'pickChild', id: child.id }),
      });
      tile.el.classList.add('admin__kid');
      return tile.el;
    });
    addKid.disabled = !canAddChild(children);
    kidBar.replaceChildren(...tiles, addKid);
  };

  const cardBodies = new Map<Section, HTMLElement>();
  const cards = el('div', 'admin__cards');
  for (const [value, title, emoji] of SECTIONS) {
    const card = el('button', 'admin__card');
    card.type = 'button';
    card.dataset.section = value;
    const head = el('span', 'admin__card-head');
    const name = el('span', 'admin__card-title', title);
    name.id = `admin-card-${value}`;
    head.append(el('span', 'admin__card-icon', emoji), name);
    const body = el('span', 'admin__card-body');
    body.id = `admin-card-${value}-body`;
    card.setAttribute('aria-labelledby', name.id);
    card.setAttribute('aria-describedby', body.id);
    card.append(head, body);
    card.addEventListener('click', () => open(value));
    cardBodies.set(value, body);
    cards.append(card);
  }
  const big = (text: string) => el('span', 'admin__card-big', text);
  const small = (text: string) => el('span', 'admin__card-hint', text);
  const pill = (text: string) => el('span', 'admin__pill', text);
  const pills = (...items: HTMLElement[]) => {
    const row = el('span', 'admin__pills');
    row.append(...items);
    return row;
  };

  /** Inhalt der Karten: der Stand des gewählten Kinds, kurz (Zahlen nur für die Eltern). */
  const renderCards = () => {
    const state = store.getState();
    const { data } = state;
    const current = data.settings.language ?? data.enabledLanguages[0];
    const flags = el('span', 'admin__card-flags');
    for (const l of LANGUAGES) {
      const flag = Object.assign(el('img', 'admin__card-flag'), {
        src: flagUrl(l),
        alt: '',
        draggable: false,
      });
      flag.dataset.off = String(!data.enabledLanguages.includes(l));
      flags.append(flag);
    }
    const total = vocabulary(current).length;
    const started = (m: Mode) => Object.keys(data[progressKey(m)][current]).length;
    cardBodies
      .get('woerter')!
      .replaceChildren(
        flags,
        big(LANGUAGE_INFO[current].name),
        small(`Begonnen: Sprechen ${started('speak')}, Hören ${started('listen')} von ${total}`),
      );

    const plant = currentPlant(data.garden);
    const garden = cardBodies.get('garten')!;
    if (!gardenOn(data)) garden.replaceChildren(big('Aus'), small('Kein Samen freigegeben.'));
    else if (!plant) garden.replaceChildren(big('Noch leer'), small('Nach der nächsten Runde.'));
    else
      garden.replaceChildren(
        Object.assign(el('img', 'admin__card-plant'), {
          src: flowerUrl(plant.flower, FLOWER_STAGES[plant.stage]),
          alt: '',
          draggable: false,
        }),
        small(`${FLOWER_NAMES[plant.flower]} · ${STAGE_NAMES[plant.stage]}`),
      );

    cardBodies
      .get('runde')!
      .replaceChildren(
        big(`${data.roundMin} Min.`),
        pills(
          pill(`Neue Wörter bremsen: ${data.brakeNew ? 'an' : 'aus'}`),
          pill(`Bedienung: ${CONTROL_NAMES[data.controls]}`),
        ),
      );

    const pending = MODES.filter((m) =>
      m === 'speak' ? !data.tutorialDone : !data.listenTutorialDone,
    ).map((m) => MODE_INFO[m].name);
    cardBodies
      .get('begleiter')!
      .replaceChildren(
        pills(
          ...COMPANIONS.map((c) =>
            pill(`${COMPANION_NAMES[c]} ${data.rest.sleeping.includes(c) ? 'schläft' : 'wach'}`),
          ),
        ),
        small(
          !tutorialsOn()
            ? 'Tutorials vorerst aus'
            : pending.length
              ? `Tutorial kommt: ${pending.join(', ')}`
              : 'Tutorials gesehen',
        ),
      );

    const [status, ...rest] = offlineText.split(' · ');
    cardBodies
      .get('system')!
      .replaceChildren(
        big(`Installation: ${status}`),
        small([...rest, `Version ${VERSION_LABEL.split(' · ')[0]}`].join(' · ')),
        ...(sync ? [small(syncSummary(sync.status()))] : []),
      );

    const children = childrenOf(state);
    cardBodies
      .get('kinder')!
      .replaceChildren(
        big(data.name ?? 'Ohne Namen'),
        small(
          `${children.length} ${children.length === 1 ? 'Kind' : 'Kinder'} · anlegen, umbenennen, löschen`,
        ),
      );
  };

  childrenPanelBody.append(
    el(
      'p',
      'admin__hint admin__kids-hint',
      'Markiert = gewählt. Alle Einstellungen im Elternbereich gelten für dieses Kind.',
    ),
    childList,
    addForm,
  );
  const overviewPanel = el('div', 'admin__panel admin__overview');
  overviewPanel.append(...(desk ? [] : [kidBar]), cards);
  // B-123: Seitenleiste am PC – oben die Kinder, darunter die Bereiche
  const nav = el('nav', 'admin__nav');
  nav.setAttribute('aria-label', 'Bereiche');
  const navButtons = new Map<Section, HTMLButtonElement>();
  const navList = el('div', 'admin__nav-sections');
  for (const [value, title, emoji] of SECTIONS) {
    const button = el('button', 'admin__nav-button');
    button.type = 'button';
    button.dataset.section = value;
    const navIcon = el('span', 'admin__nav-icon', emoji);
    navIcon.setAttribute('aria-hidden', 'true');
    button.append(navIcon, el('span', 'admin__nav-title', title));
    button.addEventListener('click', () => open(value));
    navButtons.set(value, button);
    navList.append(button);
  }
  if (desk) nav.append(kidBar, navList);
  const panels: Record<Section, HTMLElement> = {
    woerter: el('div', 'admin__panel'),
    garten: el('div', 'admin__panel'),
    runde: el('div', 'admin__panel'),
    begleiter: el('div', 'admin__panel'),
    system: el('div', 'admin__panel'),
    kinder: el('div', 'admin__panel'),
  };
  for (const [value, title] of SECTIONS) {
    panels[value].setAttribute('role', 'region');
    panels[value].setAttribute('aria-label', title);
    panels[value].dataset.section = value;
  }
  const languagesPanel = panels.woerter;

  const render = () => {
    const { data } = store.getState();
    view.dataset.section = section ?? 'uebersicht';
    // B-90: auf einer Unterseite Pfeil zurück zur Übersicht, in der Übersicht das Haus (hinaus);
    // B-123: am PC immer das Haus (die Bereiche stehen in der Seitenleiste)
    const symbol = section && !desk ? 'back' : 'home';
    if (home.querySelector('svg')?.dataset.icon !== symbol) home.replaceChildren(icon(symbol));
    overviewPanel.hidden = desk || section !== null;
    if (desk) {
      renderKidBar();
      navButtons.forEach((button, value) => {
        if (value === section) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      });
    }
    for (const [value] of SECTIONS) panels[value].hidden = section !== value;
    sectionTitle.textContent = section ? SECTION_TITLE[section] : 'Elternbereich';
    forChild.textContent = section ? (data.name ?? 'Ohne Namen') : '';
    forChild.hidden = section === null;
    if (section === null) {
      renderKidBar();
      renderCards();
    }
    if (section === 'kinder') renderChildren();

    sleepers.forEach((tile, c) => tile.setSelected(!data.rest.sleeping.includes(c)));
    tutorials.speak.setSelected(tutorialsOn() && !data.tutorialDone);
    tutorials.listen.setSelected(tutorialsOn() && !data.listenTutorialDone);
    brake.setSelected(data.brakeNew);
    controlTiles.forEach((tile, c) => tile.setSelected(data.controls === c));
    flowerTiles.forEach((tile, f: Flower) => tile.setSelected(data.enabledFlowers.includes(f)));
    duration.set(data.roundMin, ROUND_MIN_LOWEST, ROUND_MIN_HIGHEST);
    // B-114: ohne Samen ist der Garten aus – die Regler sind dann gesperrt
    const off = !gardenOn(data);
    // B-124: die Regler gelten für die markierte Blume, der Fortschritt nur für die letzte
    const plant = selectedPlant();
    const isLast = selectedIndex() === data.garden.plants.length - 1;
    const growing = !canPlant(data.garden) && isLast;
    renderPlants(off);
    currentFlower.set(plant ? FLOWERS.indexOf(plant.flower) + 1 : 0, 0, FLOWERS.length, off);
    currentStage.set(plant?.stage ?? PLANTED, PLANTED, BLOOM, off || !plant);
    currentRounds.set(growing ? data.garden.rounds : 0, 0, data.garden.need - 1, off || !growing);

    const name = LANGUAGE_INFO[language].name;
    const progress = data[progressKey(mode)]; // B-89: Lernstand des gezeigten Modus
    const enabled = data.enabledLanguages.includes(language);
    // ausgeschaltete Sprachen bleiben wählbar (Lernstand ansehen, wieder einschalten), wirken aber blass
    languages.tiles.forEach((tile, l) => {
      tile.el.dataset.off = String(!data.enabledLanguages.includes(l));
    });

    // Sicherheitsabfrage (B-89): nimmt die ganze Leiste ein, die Frage nennt Sprache und Modus
    toolbar.dataset.confirming = String(confirming);
    if (confirming) {
      const question = el(
        'p',
        'admin__question',
        `${name}, ${MODE_INFO[mode].name}: Wirklich zurücksetzen?`,
      );
      const yes = textButton('Ja, zurücksetzen');
      const no = textButton('Abbrechen');
      yes.addEventListener('click', () => {
        confirming = false;
        store.dispatch({ type: 'resetProgress', language, mode });
      });
      no.addEventListener('click', () => {
        confirming = false;
        render();
      });
      actions.replaceChildren(question, yes, no);
      if (desk) queueMicrotask(() => yes.focus()); // B-123: Enter bestätigt, Esc bricht ab
    } else {
      const reset = textButton('Lernstand zurücksetzen');
      reset.disabled = Object.keys(progress[language]).length === 0; // nichts zurückzusetzen
      reset.addEventListener('click', () => {
        confirming = true;
        render();
      });
      // B-73: gewählte Sprache ein-/ausschalten; die letzte aktive bleibt an. Gleicher Text für
      // alle Sprachen, damit der Button beim Flaggenwechsel nicht springt.
      // Beide Beschriftungen liegen übereinander, die unpassende unsichtbar – so bleibt die
      // Breite immer die der längeren.
      const toggle = textButton('');
      toggle.classList.add('admin__toggle');
      for (const label of ['Sprache ausschalten', 'Sprache einschalten']) {
        const span = el('span', '', label);
        span.hidden = label !== (enabled ? 'Sprache ausschalten' : 'Sprache einschalten');
        toggle.append(span);
      }
      // B-86: ohne Wörter nicht einschaltbar, die letzte spielbare Sprache nicht ausschaltbar
      toggle.disabled = !canToggleLanguage(data, language);
      toggle.addEventListener('click', () => store.dispatch({ type: 'toggleLanguage', language }));
      actions.replaceChildren(reset, toggle);
    }

    if (desk) {
      // B-123: am PC Tabelle oder „Verschieben“ (Wörter als Bilder in Stufen ziehen wie am iPad)
      table?.render(language, mode);
      if (table) table.el.hidden = wordsView !== 'table';
      levels.hidden = wordsView !== 'move';
      wordViews.forEach((button, value) =>
        button.setAttribute('aria-pressed', String(value === wordsView)),
      );
      if (wordsView === 'table') return;
    }
    const groups = wordsByLevel(progress, language);
    if (vocabulary(language).length === 0) {
      // B-84: ohne gewählte Aufnahmen erscheint die Sprache nicht auf der Startseite
      levels.replaceChildren(el('p', 'admin__empty', 'Noch keine Wörter vorhanden'));
      return;
    }
    levels.replaceChildren(
      ...LEVELS.map((level) => {
        const words = groups.get(level)!;
        const [title, hint] = levelLabel(level);
        const row = el('section', 'admin__level');
        row.dataset.level = level === null ? 'neu' : String(level);
        const label = el('div', 'admin__label');
        label.append(el('span', 'admin__title', `${title} · ${words.length}`));
        if (hint) label.append(el('span', 'admin__hint', hint));
        const chips = el('div', 'admin__words');
        chips.setAttribute('role', 'list');
        for (const w of words) {
          // B-88: Tipp schaltet das Wort aus (blass) bzw. wieder ein; es bleibt an seinem Platz
          const item = el('span', 'admin__item');
          item.setAttribute('role', 'listitem');
          const chip = el('button', 'admin__word', w.emoji);
          chip.type = 'button';
          chip.dataset.wordId = w.id;
          chip.title = `${w.de} · ${w[language]}`;
          chip.setAttribute('aria-label', chip.title);
          chip.setAttribute('aria-pressed', String(!data.disabledWords[language].includes(w.id)));
          // das letzte Wort bleibt an; aria-disabled statt disabled, damit es ziehbar bleibt (B-106)
          if (!canToggleWord(data, language, w.id)) chip.setAttribute('aria-disabled', 'true');
          chip.addEventListener('click', () =>
            store.dispatch({ type: 'toggleWord', language, id: w.id }),
          );
          item.append(chip);
          chips.append(item);
        }
        row.append(label, chips);
        return row;
      }),
    );
    fitLevels();
  };

  // zuerst die Größe aus dem CSS (44 px bzw. 28 px auf dem iPhone), nur bei Überlauf kleiner
  const fitLevels = () => {
    levels.style.removeProperty('--word-size');
    if (levels.clientHeight === 0) return; // anderer Reiter: beim Einblenden neu einpassen
    const fits = () => levels.scrollHeight <= levels.clientHeight + 1;
    if (fits()) return;
    const start = levels.querySelector<HTMLElement>('.admin__word')?.offsetWidth ?? 44;
    const min = parseFloat(getComputedStyle(levels).getPropertyValue('--word-min')) || 44;
    for (const size of WORD_SIZES) {
      if (size >= start || size < min) continue;
      levels.style.setProperty('--word-size', `${size}px`);
      if (fits()) return;
    }
  };
  const observer =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => fitLevels());
  observer?.observe(levels);

  const toolbar = el('div', 'admin__toolbar');
  toolbar.append(modes.el, languages.el, actions);

  // B-106: Tippen schaltet (oben), Ziehen legt das Wort in eine andere Zeile; „Neu“ löscht den
  // Lernstand des Worts in diesem Modus
  const stopDrag = enableDragMove(levels, {
    items: '.admin__word',
    targets: '.admin__level',
    onDrop: (item, target) => {
      const id = item.dataset.wordId;
      const level = target.dataset.level;
      if (!id || level === undefined) return;
      const box = level === 'neu' ? null : Number(level);
      const at = new Date().toISOString();
      store.dispatch({ type: 'moveWord', language, mode, id, box, at });
    },
  });

  // B-123: am PC wahlweise die Zeilen zum Ziehen („Verschieben“, Standard) oder die Tabelle
  let wordsView: 'table' | 'move' = 'move';
  const wordViews = new Map<'table' | 'move', HTMLButtonElement>();
  const wordViewSwitch = el('div', 'admin__word-views');
  wordViewSwitch.setAttribute('role', 'group');
  wordViewSwitch.setAttribute('aria-label', 'Ansicht der Wörter');
  for (const [value, label] of [
    ['move', 'Verschieben'],
    ['table', 'Tabelle'],
  ] as const) {
    const button = textButton(label);
    button.classList.add('admin__word-view');
    button.addEventListener('click', () => {
      wordsView = value;
      render();
    });
    wordViews.set(value, button);
    wordViewSwitch.append(button);
  }
  const table = desk
    ? createWordTable(
        store,
        LEVELS.map((level) => ({ level, label: levelOption(level) })),
      )
    : null;
  if (table) {
    toolbar.append(wordViewSwitch);
    languagesPanel.append(toolbar, table.el, levels);
  } else {
    languagesPanel.append(toolbar, levels);
  }
  panels.runde.append(roundSettings);
  panels.begleiter.append(companionSettings);
  panels.system.append(deviceSettings);
  panels.garten.append(seedsPanel);
  panels.kinder.append(childrenPanelBody);
  const body = el('div', 'admin__body');
  if (desk) {
    view.dataset.layout = 'desk';
    const content = el('div', 'admin__content');
    content.append(...SECTIONS.map(([value]) => panels[value]));
    body.append(nav, content);
  } else {
    body.append(overviewPanel, ...SECTIONS.map(([value]) => panels[value]));
  }
  view.append(createAppHeader({ start: headerStart, end: forChild }), body);
  // Skill pwa: „Neue Version verfügbar“ (Vorlage update-hinweis.ts) – nur hier im Elternbereich,
  // nie für das Kind (Nutzerentscheidung 2026-12-09); sonst wird eine neue Version beim nächsten
  // Start aktiv. Aussehen: .view--admin .update in admin.css
  const stopUpdateHinweis = mountUpdateHinweis(view);
  render();

  // B-123: Esc bricht Abfragen ab (Lernstand zurücksetzen, Kind löschen bzw. umbenennen)
  view.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!confirming && childAction === null) return;
    event.preventDefault();
    confirming = false;
    childAction = null;
    render();
  });

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.view !== 'admin') return;
    if (state.data !== previous.data || state.children !== previous.children) render();
  });
  return {
    el: view,
    dispose: () => {
      unsubscribe();
      stopDrag();
      observer?.disconnect();
      offline.stop();
      stopUpdateHinweis();
      backup?.stop();
      unsubscribeSync?.();
    },
  };
}
