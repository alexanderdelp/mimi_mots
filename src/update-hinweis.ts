/**
 * Hinweis „Neue Version verfügbar“ – `UpdateHinweis.tsx` aus dem Skill `pwa` ohne Framework: gleiche
 * Logik mit `onUpdateAvailable` und `activateUpdate` aus `pwa-update.ts`, gleiche Texte, Aussehen
 * `.update` in `pwa-basis.css`.
 *
 * mimi_mots zeigt ihn nur im Elternbereich (views/admin.ts): Für das Kind gibt es kein Popup, eine
 * neue Version wird sonst beim nächsten Start aktiv (anforderungen.md, Service Worker).
 */
import { activateUpdate, onUpdateAvailable } from './pwa-update';

/** Setzt den Hinweis in `parent`, sobald eine neue Version bereitsteht. Gibt das Abmelden zurück. */
export function mountUpdateHinweis(parent: HTMLElement): () => void {
  let box: HTMLElement | null = null;
  const show = () => {
    if (box) return;
    box = document.createElement('div');
    box.className = 'update';
    box.setAttribute('role', 'status');
    const text = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = 'Neue Version verfügbar';
    const note = document.createElement('small');
    note.textContent = 'Deine Daten bleiben erhalten.';
    text.append(title, note);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Jetzt aktualisieren';
    button.addEventListener('click', () => {
      button.disabled = true;
      title.textContent = 'Wird aktualisiert …';
      note.remove();
      void activateUpdate();
    });
    box.append(text, button);
    parent.append(box);
  };
  const stop = onUpdateAvailable(show);
  return () => {
    stop();
    box?.remove();
  };
}
