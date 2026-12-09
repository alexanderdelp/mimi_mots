// Skill pwa: Grundlagen für iPhone/iPad (Vorlage), vor den eigenen Styles
import './styles/pwa-basis.css';
import './styles/tokens.css';
import './styles/base.css';
// B-92: eine Datei je Ansicht, damit parallele Aufgaben selten dieselbe Datei ändern
import './styles/components.css';
import './styles/portrait.css';
import './styles/welcome.css';
import './styles/start.css';
import './styles/round.css';
import './styles/end.css';
import './styles/sleep.css';
import './styles/admin.css';
import './styles/words.css';
import './styles/seed.css';
import './styles/garden.css';
import { COMPANION_NAMES, cartwheelAvatarUrl } from './components/avatar';
import { icon } from './components/icons';
import { DESK_QUERY, isParentPath } from './desk';
import { BUILD, stageBadge } from './env';
import { watchInstallation } from './offline';
import { markAppStarted, startPwaUpdates } from './pwa-update';
import { load, persistOnChange } from './storage';
import { createStore, type Store, type ViewName } from './state';
import { createApi } from './sync/api';
import { setSync } from './sync';
import { startSync } from './sync/sync';
import type { ViewHandle } from './views/view';
import { renderWelcome } from './views/welcome';
import { renderStart } from './views/start';
import { renderRound } from './views/round';
import { renderEnd } from './views/end';
import { renderSleep } from './views/sleep';
import { renderAdmin } from './views/admin';
import { renderWords } from './views/words';
import { renderSeed } from './views/seed';
import { renderGarden } from './views/garden';

const VIEWS: Record<ViewName, (store: Store) => ViewHandle> = {
  welcome: renderWelcome,
  start: renderStart,
  round: renderRound,
  end: renderEnd,
  sleep: renderSleep,
  admin: renderAdmin,
  words: renderWords,
  seed: renderSeed,
  garden: renderGarden,
};

const PORTRAIT_QUERY = '(orientation: portrait)';

/**
 * Hochformat-Hinweis (B-52/B-72): gewählter Begleiter beim Radschlagen und Dreh-Symbol, ohne
 * Text („iPad drehen“ nur für Screenreader). iOS ignoriert die Ausrichtung im Manifest, deshalb
 * dieser Hinweis statt einer Sperre.
 */
function createPortraitOverlay(store: Store): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'portrait-overlay';
  overlay.setAttribute('role', 'alert');
  overlay.setAttribute('aria-label', 'iPad drehen');
  overlay.hidden = true;

  const avatarSlot = document.createElement('div');
  avatarSlot.className = 'portrait-overlay__avatar';
  // Bild erst setzen, wenn das Overlay erscheint – sonst lädt der Browser es unnötig im Hintergrund
  let shownCompanion: string | null = null;
  const showCompanion = () => {
    const companion = store.getState().data.settings.companion ?? 'mimi';
    if (companion === shownCompanion) return;
    shownCompanion = companion;
    const box = document.createElement('div');
    box.className = 'avatar';
    const img = document.createElement('img');
    img.src = cartwheelAvatarUrl(companion);
    img.alt = COMPANION_NAMES[companion];
    img.draggable = false;
    box.append(img);
    avatarSlot.replaceChildren(box);
  };
  store.subscribe((state) => {
    if (state.portrait) showCompanion();
  });
  if (store.getState().portrait) showCompanion();

  overlay.append(avatarSlot, icon('rotate', 'portrait-overlay__icon'));
  return overlay;
}

function start(app: HTMLElement) {
  const portraitQuery = window.matchMedia(PORTRAIT_QUERY);
  // B-97/B-90: gespeichert sind alle Kinder; der Store kennt alle und arbeitet mit dem aktiven
  const stored = load();
  const store = createStore(stored, portraitQuery.matches);

  const viewRoot = document.createElement('div');
  viewRoot.className = 'view-root';
  const overlay = createPortraitOverlay(store);
  app.replaceChildren(viewRoot, overlay);
  // Umgebungs-Abzeichen (nicht in Produktion), über allem, nicht antippbar
  const badge = stageBadge(BUILD.stage, BUILD.branch);
  if (badge) app.append(badge);

  let current: ViewHandle | null = null;
  const showView = (name: ViewName) => {
    current?.dispose?.();
    current = VIEWS[name](store);
    viewRoot.replaceChildren(current.el);
  };
  // B-123: am PC kein Hochformat-Hinweis im Elternbereich (schmales Fenster ist dort kein Problem)
  const deskQuery = window.matchMedia(DESK_QUERY);
  const showOverlay = () => {
    const { portrait, view } = store.getState();
    const shown = portrait && !(deskQuery.matches && view === 'admin');
    overlay.hidden = !shown;
    viewRoot.inert = shown;
  };

  persistOnChange(store, stored);
  // B-122: Abgleich mit der Datenbank – ohne Anmeldung geht kein Request nach außen
  setSync(startSync(store, createApi()));
  store.subscribe((state, previous) => {
    if (state.view !== previous.view) showView(state.view);
    if (state.portrait !== previous.portrait || state.view !== previous.view) showOverlay();
    // B-123: Elternbereich über /eltern verlassen → wieder die normale Adresse
    if (previous.view === 'admin' && state.view !== 'admin' && isParentPath(location.pathname)) {
      history.replaceState(null, '', '/');
    }
  });
  portraitQuery.addEventListener('change', (e) =>
    store.dispatch({ type: 'orientation', portrait: e.matches }),
  );
  // Als Home-Bildschirm-App bleibt sie oft im Speicher: beim Zurückholen den Tag prüfen (B-65).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') store.dispatch({ type: 'day' });
  });

  // B-123: /eltern öffnet den Elternbereich direkt (ohne langes Halten)
  if (isParentPath(location.pathname)) store.dispatch({ type: 'admin' });
  showView(store.getState().view);
  showOverlay();
  // B-129: gestartet – der Notausgang in index.html bleibt aus (bzw. verschwindet wieder, falls die
  // App erst nach mehr als 8 s startet)
  markAppStarted();
  document.getElementById('rescue')?.remove();
}

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  start(app);
}
// B-51/B-120: nur im Build gibt es einen Service Worker (der Dev-Server erzeugt keinen). Anmelden
// und nach Updates suchen: Vorlage aus dem Skill pwa; die Zeile „Installation“ merkt sich
// abgebrochene Updates (offline.ts).
if (import.meta.env.PROD) {
  startPwaUpdates();
  watchInstallation();
}
