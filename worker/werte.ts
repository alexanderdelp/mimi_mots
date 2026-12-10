/**
 * Feste Werte des Workers. Eigene Datei, weil workerd (`wrangler dev`) beim Start jeden benannten Export
 * des Hauptmoduls (worker/index.ts) als Einstiegspunkt prüft und alles ablehnt, was keine Funktion bzw.
 * kein Handler ist („Incorrect type for map entry …“) – dann startet der Worker lokal gar nicht.
 */

/** Cron der täglichen Sicherung (UTC), derselbe Ausdruck wie in wrangler.jsonc. */
export const SICHERUNG_CRON = '17 3 * * *';
