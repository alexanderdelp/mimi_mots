/**
 * Feste Werte des Workers. Eigene Datei, weil workerd (`wrangler dev`) beim Start jeden benannten Export
 * des Hauptmoduls (worker/index.ts) als Einstiegspunkt prüft und alles ablehnt, was keine Funktion bzw.
 * kein Handler ist („Incorrect type for map entry 'HSTS'“) – dann startet der Worker lokal gar nicht.
 */

/** B-125: HSTS für ein Jahr – ohne `includeSubDomains`, jede Adresse (Vorschauen) für sich. */
export const HSTS = 'max-age=31536000';

/** Cron der täglichen Sicherung (UTC), derselbe Ausdruck wie in wrangler.jsonc. */
export const SICHERUNG_CRON = '17 3 * * *';
