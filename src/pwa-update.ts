/**
 * PWA-Updates – Vorlage aus dem Skill `pwa` (Repo grundlagen). Unverändert nach `src/pwa-update.ts`
 * übernehmen; `pruefen.py` meldet Abweichungen.
 *
 * Neue Versionen werden nur auf Tippen aktiviert, nie mitten in einer Eingabe oder einem Spiel.
 * Aufruf: `startPwaUpdates()` einmal beim Start (main.ts), den Hinweis zeigt `UpdateHinweis`.
 * Braucht in `vite.config.ts` `registerType: 'prompt'` und `injectRegister: false`, in
 * `src/vite-env.d.ts` die Zeile `/// <reference types="vite-plugin-pwa/client" />`.
 */
import { registerSW } from 'virtual:pwa-register';

/** Spätestens nach dieser Zeit wird neu geladen, auch wenn der Browser den Wechsel nicht meldet (iOS). */
export const RELOAD_FALLBACK_MS = 2500;

/** So oft wird im Vordergrund nach Updates geschaut – Geräte bleiben oft stundenlang offen. */
export const UPDATE_CHECK_MS = 30 * 60_000;

let registration: ServiceWorkerRegistration | undefined;
let registerError: string | undefined;
let available = false;
const listeners = new Set<() => void>();

function announce(): void {
  available = true;
  for (const listener of listeners) listener();
}

/**
 * Nach dem ersten Zeichnen aufrufen: schaltet den Notausgang (notausgang.html) ab. Startet die App erst
 * nach mehr als 8 s (langsames Netz, altes Gerät), verschwindet ein schon gezeigtes „Reparieren“ wieder.
 */
export function markAppStarted(): void {
  document.documentElement.setAttribute('data-started', '');
  document.getElementById('rescue')?.remove();
}

/**
 * Liefert die Anmeldung keine Registrierung (Service Worker gesperrt, z. B. Playwright
 * `serviceWorkers: 'block'`), scheitert workbox-window an `registration.waiting`. Das ist kein Fehler
 * der App: Es gibt dann einfach keinen Service Worker.
 */
function isMissingRegistration(error: unknown): boolean {
  return error instanceof TypeError && /\bwaiting\b/.test(error.message);
}

/** Service Worker anmelden und nach Updates schauen. Einmal beim Start aufrufen. */
export function startPwaUpdates(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  registerSW({
    onNeedRefresh: announce,
    onRegisteredSW: (_url, reg) => {
      registration = reg;
      if (!reg) return;
      watchForUpdates(reg);
      if (reg.waiting) announce(); // schon beim letzten Besuch geladen, aber nicht aktiviert
    },
    onRegisterError: (error: unknown) => {
      if (isMissingRegistration(error)) return;
      registerError = error instanceof Error ? error.message : String(error);
    },
  });
}

/** Fehler bei der Anmeldung des Service Workers, z. B. für eine Statuszeile in den Einstellungen. */
export function pwaRegisterError(): string | undefined {
  return registerError;
}

/** Meldet, sobald eine neue Version bereitsteht (sofort, falls schon eine wartet). Gibt das Abmelden zurück. */
export function onUpdateAvailable(listener: () => void): () => void {
  listeners.add(listener);
  if (available) listener();
  return () => {
    listeners.delete(listener);
  };
}

/** Wartende Version aktivieren und neu laden („Jetzt aktualisieren“). */
export async function activateUpdate(): Promise<void> {
  applyUpdate(registration ?? (await navigator.serviceWorker?.getRegistration()));
}

/**
 * Neue Version aktivieren und neu laden. Bewusst ohne workbox-window: Dort passiert nichts, wenn beim
 * Tippen keine Version (mehr) wartet – etwa weil inzwischen eine noch neuere kam – oder wenn iOS den
 * Wechsel des Service Workers nicht meldet.
 */
export function applyUpdate(
  reg: ServiceWorkerRegistration | undefined,
  reload: () => void = () => window.location.reload(),
): void {
  let done = false;
  const reloadOnce = () => {
    if (done) return;
    done = true;
    reload();
  };
  const waiting = reg?.waiting;
  if (!waiting) {
    reloadOnce(); // nichts wartet mehr (schon aktiv) → einfach neu laden
    return;
  }
  navigator.serviceWorker?.addEventListener('controllerchange', reloadOnce, { once: true });
  waiting.addEventListener('statechange', () => {
    if (waiting.state === 'activated' || waiting.state === 'redundant') reloadOnce();
  });
  waiting.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(reloadOnce, RELOAD_FALLBACK_MS);
}

/**
 * Nach neuen Versionen schauen: beim Zurückkehren in die App (iOS hält PWAs tagelang im Speicher)
 * und regelmäßig, solange sie sichtbar ist (ein wach gehaltenes Gerät sieht nie „visibilitychange“).
 */
export function watchForUpdates(
  reg: Pick<ServiceWorkerRegistration, 'update'>,
  doc: Document = document,
): () => void {
  const check = () => {
    if (doc.visibilityState === 'visible') reg.update().catch(() => undefined); // offline – egal
  };
  doc.addEventListener('visibilitychange', check);
  const timer = setInterval(check, UPDATE_CHECK_MS);
  return () => {
    doc.removeEventListener('visibilitychange', check);
    clearInterval(timer);
  };
}

/**
 * Von Hand nach einer neuen Version suchen, z. B. über „Nach Updates suchen“ in den Einstellungen.
 * Ist eine da, erscheint zusätzlich der Hinweis.
 */
export async function checkForUpdate(waitMs = 15_000): Promise<'update' | 'current' | 'offline'> {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return 'current'; // Entwicklungsmodus ohne Service Worker
  try {
    await reg.update();
  } catch {
    return 'offline';
  }
  const installing = reg.installing;
  if (!reg.waiting && installing) {
    // Neue Version lädt gerade – warten, bis sie bereitsteht
    await new Promise<void>((resolve) => {
      installing.addEventListener('statechange', () => {
        if (installing.state !== 'installing') resolve();
      });
      setTimeout(resolve, waitMs);
    });
  }
  if (reg.waiting) {
    announce();
    return 'update';
  }
  return 'current';
}

/** Nur für Tests: Zustand zurücksetzen. */
export function resetForTests(): void {
  registration = undefined;
  registerError = undefined;
  available = false;
  listeners.clear();
}
