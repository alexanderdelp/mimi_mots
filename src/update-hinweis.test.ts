// @vitest-environment jsdom
// Tests zur Vorlage `update-hinweis.ts` (Skill `pwa`). Mit übernehmen; braucht jsdom (Kommentar in Zeile 1).
import { afterEach, describe, expect, it, vi } from 'vitest';

const update = vi.hoisted(() => ({
  listener: undefined as (() => void) | undefined,
  activate: vi.fn(async () => undefined),
}));
vi.mock('./pwa-update', () => ({
  onUpdateAvailable: (listener: () => void) => {
    update.listener = listener;
    return () => {
      update.listener = undefined;
    };
  },
  activateUpdate: update.activate,
}));

import { mountUpdateHinweis } from './update-hinweis';

afterEach(() => document.body.replaceChildren());

describe('Hinweis „Neue Version verfügbar“ ohne Framework', () => {
  it('erscheint erst, wenn eine neue Version bereitsteht, und nur einmal', () => {
    const stop = mountUpdateHinweis(document.body);
    expect(document.querySelector('.update')).toBeNull();
    update.listener?.();
    update.listener?.();
    const hints = document.querySelectorAll('.update');
    expect(hints).toHaveLength(1);
    expect(hints[0].getAttribute('role')).toBe('status');
    expect(hints[0].textContent).toBe(
      'Neue Version verfügbarDeine Daten bleiben erhalten.Jetzt aktualisieren',
    );
    stop();
  });

  it('aktualisiert auf Tippen und sperrt den Knopf', () => {
    const stop = mountUpdateHinweis(document.body);
    update.listener?.();
    const button = document.querySelector<HTMLButtonElement>('.update button')!;
    button.click();
    expect(update.activate).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);
    expect(document.querySelector('.update span')?.textContent).toBe('Wird aktualisiert …');
    stop();
  });

  it('räumt beim Abmelden auf', () => {
    const stop = mountUpdateHinweis(document.body);
    update.listener?.();
    stop();
    expect(document.querySelector('.update')).toBeNull();
    expect(update.listener).toBeUndefined();
  });
});
