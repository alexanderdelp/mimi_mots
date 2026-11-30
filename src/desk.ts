// B-123: Elternbereich am PC. Dieselbe App; mit Maus (Zeiger fein, Hover) sieht der Elternbereich
// anders aus und kann mehr. iPad und iPhone (Touch) bleiben wie bisher.

/** Gerät mit Maus bzw. Trackpad als Hauptzeiger (PC, Mac). */
export const DESK_QUERY = '(hover: hover) and (pointer: fine)';

/** Läuft die App am PC? (ohne matchMedia, z. B. in Unit-Tests: nein) */
export function isDesk(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(DESK_QUERY).matches;
}

/** Adresse, die direkt den Elternbereich öffnet (ohne langes Halten). */
export const PARENT_PATH = '/eltern';

/** Öffnet diese Adresse direkt den Elternbereich? (`/eltern`, auch mit `/` am Ende) */
export function isParentPath(pathname: string): boolean {
  return pathname.replace(/\/+$/, '') === PARENT_PATH;
}
