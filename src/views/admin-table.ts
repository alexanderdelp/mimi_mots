// B-123: Wörter als Tabelle – nur im Elternbereich am PC (Maus und Tastatur). Je Modus und Sprache
// alle Wörter mit Bild, deutschem Wort, Fremdwort, Stufe (Auswahlfeld), wie oft gesehen und an/aus.
// Mehrere Wörter per Kästchen markieren und gemeinsam in eine Stufe legen bzw. ein-/ausschalten;
// die Suche filtert. Die Zeilen werden nur beim Wechsel von Sprache oder Modus neu gebaut, sonst
// nur aktualisiert – so bleibt der Fokus beim Arbeiten mit der Tastatur stehen.
import { LANGUAGE_INFO } from '../data/languages';
import { vocabulary } from '../data/vocabulary';
import type { Language, Word } from '../data/words';
import type { Mode } from '../storage';
import { canToggleWord, progressKey, type Store } from '../state';

/** Eine Stufe im Auswahlfeld: null = Neu (noch nicht dran). */
export interface LevelOption {
  level: number | null;
  label: string;
}

const levelValue = (level: number | null) => (level === null ? 'neu' : String(level));
const parseLevel = (value: string) => (value === 'neu' ? null : Number(value));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string): HTMLButtonElement {
  const node = el('button', 'text-button text-button--secondary admin__table-button', label);
  node.type = 'button';
  return node;
}

function levelSelect(levels: readonly LevelOption[], label: string): HTMLSelectElement {
  const select = el('select', 'admin__table-select');
  select.setAttribute('aria-label', label);
  for (const { level, label: text } of levels) {
    const option = el('option', '', text);
    option.value = levelValue(level);
    select.append(option);
  }
  return select;
}

interface Row {
  word: Word;
  tr: HTMLTableRowElement;
  check: HTMLInputElement;
  select: HTMLSelectElement;
  seen: HTMLTableCellElement;
  on: HTMLInputElement;
}

/** Text, in dem die Suche sucht: deutsches Wort, Fremdwort (ggf. Kana), id. */
export function searchText(word: Word, language: Language): string {
  return [word.de, word[language], language === 'ja' ? word.jaKana : '', word.id]
    .join(' ')
    .toLowerCase();
}

export function createWordTable(store: Store, levels: readonly LevelOption[]) {
  let language: Language = 'en';
  let mode: Mode = 'speak';
  let built = '';
  let query = '';
  const selected = new Set<string>();
  const rows = new Map<string, Row>();

  const root = el('div', 'admin__table-wrap');

  // Leiste über der Tabelle: Suche, Zahl der markierten, gemeinsame Aktionen
  const tools = el('div', 'admin__table-tools');
  const search = el('input', 'admin__table-search');
  search.type = 'search';
  search.placeholder = 'Suchen';
  search.setAttribute('aria-label', 'Wörter suchen');
  search.autocomplete = 'off';
  search.spellcheck = false;
  const count = el('span', 'admin__table-count');
  count.setAttribute('role', 'status');
  const bulkLevel = levelSelect(levels, 'Stufe für die markierten Wörter');
  const move = button('In Stufe legen');
  const turnOn = button('Einschalten');
  const turnOff = button('Ausschalten');
  tools.append(search, count, bulkLevel, move, turnOn, turnOff);

  const table = el('table', 'admin__table');
  const head = el('thead', '');
  const headRow = el('tr', '');
  const all = el('input', 'admin__table-check');
  all.type = 'checkbox';
  all.setAttribute('aria-label', 'Alle markieren');
  const allCell = el('th', 'admin__table-col-check');
  allCell.append(all);
  const foreignHead = el('th', '', '');
  headRow.append(
    allCell,
    el('th', 'admin__table-col-emoji', 'Bild'),
    el('th', '', 'Deutsch'),
    foreignHead,
    el('th', '', 'Stufe'),
    el('th', 'admin__table-col-num', 'Gesehen'),
    el('th', 'admin__table-col-on', 'An'),
  );
  for (const th of headRow.children) th.setAttribute('scope', 'col');
  head.append(headRow);
  const body = el('tbody', '');
  const empty = el('p', 'admin__empty', 'Keine Wörter gefunden');
  table.append(head, body);
  const scroller = el('div', 'admin__table-scroll');
  scroller.append(table, empty);
  root.append(tools, scroller);

  const visibleIds = () => [...rows.values()].filter((r) => !r.tr.hidden).map((r) => r.word.id);

  const build = () => {
    built = `${language}|${mode}`;
    selected.clear();
    rows.clear();
    foreignHead.textContent = LANGUAGE_INFO[language].name;
    body.replaceChildren(
      ...vocabulary(language).map((word) => {
        const tr = el('tr', 'admin__table-row');
        tr.dataset.wordId = word.id;
        const name = `${word.de} · ${word[language]}`;
        const check = el('input', 'admin__table-check');
        check.type = 'checkbox';
        check.setAttribute('aria-label', `${name} markieren`);
        check.addEventListener('change', () => {
          if (check.checked) selected.add(word.id);
          else selected.delete(word.id);
          update();
        });
        const select = levelSelect(levels, `Stufe von ${name}`);
        select.addEventListener('change', () => {
          const box = parseLevel(select.value);
          const at = new Date().toISOString();
          store.dispatch({ type: 'moveWord', language, mode, id: word.id, box, at });
          update(); // abgelehnt (z. B. gleiche Stufe): Feld zeigt wieder den Stand
        });
        const on = el('input', 'admin__table-check');
        on.type = 'checkbox';
        on.setAttribute('aria-label', `${name} an`);
        on.addEventListener('change', () => {
          store.dispatch({ type: 'toggleWord', language, id: word.id });
          update();
        });
        const cells = [
          check,
          el('span', 'admin__table-emoji', word.emoji),
          word.de,
          word[language],
          select,
        ].map((content, i) => {
          const td = el(
            'td',
            i === 0 ? 'admin__table-col-check' : i === 1 ? 'admin__table-col-emoji' : '',
          );
          td.append(content);
          return td;
        });
        const seen = el('td', 'admin__table-col-num');
        const onCell = el('td', 'admin__table-col-on');
        onCell.append(on);
        tr.append(...cells, seen, onCell);
        rows.set(word.id, { word, tr, check, select, seen, on });
        return tr;
      }),
    );
  };

  /** Stand aus dem Store in die Zeilen übernehmen (ohne neu zu bauen). */
  const update = () => {
    const { data } = store.getState();
    const entries = data[progressKey(mode)][language];
    const disabled = data.disabledWords[language];
    const needle = query.trim().toLowerCase();
    for (const row of rows.values()) {
      const id = row.word.id;
      const entry = entries[id];
      const value = levelValue(entry?.box ?? null);
      if (row.select.value !== value) row.select.value = value;
      row.tr.dataset.level = value;
      row.seen.textContent = entry ? String(entry.seen) : '–';
      const isOn = !disabled.includes(id);
      row.on.checked = isOn;
      row.tr.dataset.off = String(!isOn);
      // das letzte Wort bleibt an (wie auf dem iPad)
      row.on.disabled = isOn && !canToggleWord(data, language, id);
      row.check.checked = selected.has(id);
      row.tr.hidden = needle !== '' && !searchText(row.word, language).includes(needle);
    }
    const visible = visibleIds();
    const marked = visible.filter((id) => selected.has(id)).length;
    all.checked = visible.length > 0 && marked === visible.length;
    all.indeterminate = marked > 0 && marked < visible.length;
    all.disabled = visible.length === 0;
    empty.hidden = visible.length > 0;
    count.textContent = selected.size === 0 ? 'Nichts markiert' : `${selected.size} markiert`;
    for (const b of [move, turnOn, turnOff]) b.disabled = selected.size === 0;
    bulkLevel.disabled = selected.size === 0;
  };

  search.addEventListener('input', () => {
    query = search.value;
    update();
  });
  all.addEventListener('change', () => {
    for (const id of visibleIds()) {
      if (all.checked) selected.add(id);
      else selected.delete(id);
    }
    update();
  });
  move.addEventListener('click', () => {
    const box = parseLevel(bulkLevel.value);
    const at = new Date().toISOString();
    for (const id of selected) store.dispatch({ type: 'moveWord', language, mode, id, box, at });
    update();
  });
  const switchSelected = (wanted: boolean) => {
    for (const id of selected) {
      const { data } = store.getState();
      const isOn = !data.disabledWords[language].includes(id);
      if (isOn === wanted) continue;
      if (isOn && !canToggleWord(data, language, id)) continue; // das letzte bleibt an
      store.dispatch({ type: 'toggleWord', language, id });
    }
    update();
  };
  turnOn.addEventListener('click', () => switchSelected(true));
  turnOff.addEventListener('click', () => switchSelected(false));

  return {
    el: root,
    /** Sprache und Modus zeigen; beim Wechsel neu bauen (Markierungen fallen weg). */
    render(nextLanguage: Language, nextMode: Mode) {
      language = nextLanguage;
      mode = nextMode;
      if (built !== `${language}|${mode}`) build();
      update();
    },
  };
}
