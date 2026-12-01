/**
 * B-122: Zeile „Sichern“ auf der Seite „Gerät“ (B-127: „Account“ auf der Seite „System“) im Elternbereich – anmelden mit Code per Mail,
 * Stand des Abgleichs, abmelden. Das Kind sieht davon nichts.
 */
import type { Sync, SyncStatus } from '../sync/sync';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, type: 'button' | 'submit' = 'button'): HTMLButtonElement {
  const b = el('button', 'text-button text-button--secondary', label);
  b.type = type;
  return b;
}

const ERRORS: Record<NonNullable<SyncStatus['error']>, string> = {
  code: 'Code stimmt nicht.',
  attempts: 'Bitte einen neuen Code anfordern.',
  email: 'Die Mail-Adresse stimmt nicht.',
  offline: 'Keine Verbindung.',
  server: 'Hat nicht geklappt. Später noch mal.',
};

/** Uhrzeit (heute) bzw. Datum und Uhrzeit des letzten Abgleichs. */
export function syncTime(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return `heute ${time}`;
  return `${at.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })} ${time}`;
}

/** Kurzer Stand für die Karte „System“. */
export function syncSummary(status: SyncStatus, now?: Date): string {
  if (status.phase !== 'in') return 'Account: aus';
  if (status.problem === 'forbidden') return 'Account: nicht freigeschaltet';
  if (status.lastSyncAt && status.problem === null) {
    return `Gesichert: ${syncTime(status.lastSyncAt, now)}`;
  }
  return 'Account: noch nicht gesichert';
}

/** Zustand im angemeldeten Fall. */
export function syncState(status: SyncStatus, now?: Date): string {
  if (status.busy) return 'Gleicht ab …';
  if (status.problem === 'forbidden') return 'Diese Mail-Adresse ist nicht freigeschaltet.';
  if (status.problem !== null || !status.lastSyncAt) {
    return status.lastSyncAt
      ? `Noch nicht gesichert. Zuletzt: ${syncTime(status.lastSyncAt, now)}`
      : 'Noch nicht gesichert.';
  }
  return `Gesichert: ${syncTime(status.lastSyncAt, now)}`;
}

export function syncRow(sync: Sync): { el: HTMLElement; stop(): void } {
  const row = el('section', 'admin__setting admin__setting--sync');
  const label = el('div', 'admin__label');
  const title = el('span', 'admin__title', 'Account');
  const hint = el('span', 'admin__hint');
  label.append(title, hint);
  const control = el('div', 'admin__sync');
  row.append(label, control);

  // Mail-Adresse
  const emailForm = el('form', 'admin__sync-form');
  const email = el('input', 'admin__name-input admin__sync-input');
  email.type = 'email';
  email.autocomplete = 'email';
  email.placeholder = 'Mail-Adresse';
  email.spellcheck = false;
  email.setAttribute('autocapitalize', 'off');
  email.setAttribute('autocorrect', 'off');
  email.setAttribute('aria-label', 'Mail-Adresse');
  email.enterKeyHint = 'send';
  const sendCode = button('Code schicken', 'submit');
  emailForm.append(email, sendCode);
  emailForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (email.value.trim() === '') return;
    email.blur();
    void sync.sendCode(email.value);
  });

  // Code aus der Mail
  const codeForm = el('form', 'admin__sync-form');
  const code = el('input', 'admin__name-input admin__sync-input admin__sync-code');
  code.type = 'text';
  code.inputMode = 'numeric';
  code.autocomplete = 'one-time-code';
  code.maxLength = 12;
  code.placeholder = 'Code';
  code.setAttribute('aria-label', 'Code aus der Mail');
  code.enterKeyHint = 'go';
  const signIn = button('Anmelden', 'submit');
  const other = button('Andere Adresse');
  other.classList.add('admin__sync-other');
  codeForm.append(code, signIn, other);
  codeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (code.value.trim() === '') return;
    code.blur();
    void sync.signIn(code.value);
  });
  other.addEventListener('click', () => {
    code.value = '';
    sync.cancelCode();
  });

  // angemeldet
  const signedIn = el('div', 'admin__sync-form');
  const now = button('Jetzt abgleichen');
  const signOut = button('Abmelden');
  signedIn.append(now, signOut);
  now.addEventListener('click', () => void sync.syncNow());
  signOut.addEventListener('click', () => void sync.signOut());

  const message = el('p', 'admin__child-hint admin__sync-message');
  message.setAttribute('role', 'status');
  control.append(emailForm, codeForm, signedIn, message);

  let phase: SyncStatus['phase'] | null = null;
  const render = (status: SyncStatus) => {
    emailForm.hidden = status.phase !== 'out';
    codeForm.hidden = status.phase !== 'code';
    signedIn.hidden = status.phase !== 'in';
    row.dataset.phase = status.phase;
    for (const b of [sendCode, signIn, other, now, signOut]) b.disabled = status.busy;
    if (status.phase === 'out') {
      hint.textContent = 'Lernstand im Konto sichern und mit anderen Geräten abgleichen.';
      message.textContent = status.error ? ERRORS[status.error] : '';
    } else if (status.phase === 'code') {
      hint.textContent = `Code aus der Mail an ${status.email ?? ''}`;
      message.textContent = status.error ? ERRORS[status.error] : '';
      if (phase !== 'code') {
        code.value = '';
        code.focus();
      }
    } else {
      hint.textContent = `Angemeldet als ${status.email ?? ''}`;
      message.textContent = syncState(status);
    }
    phase = status.phase;
  };
  render(sync.status());
  const unsubscribe = sync.subscribe(render);
  return { el: row, stop: unsubscribe };
}
