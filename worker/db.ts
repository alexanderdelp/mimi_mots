/**
 * Datenbankzugang im Worker – Vorlage aus dem Skill `neon` (nach kalender `worker/db.ts`). Nach `worker/db.ts`.
 * Neon über HTTP (`@neondatabase/serverless`), ohne Pool und ohne Hyperdrive. Die Adresse kommt aus der
 * Konfiguration der Stufe (`env.DATABASE_URL`), nie aus dem Host der Anfrage. Fehlt sie: 503 (siehe SKILL.md).
 *
 * Der HTTP-Treiber kennt nur Batch-Transaktionen (alle Anweisungen auf einmal, kein Lesen dazwischen).
 * Bedingte Schreibzugriffe deshalb in einer Anweisung: `update … where version = $n returning …`,
 * `insert … on conflict … do update … where …`.
 */
import { neon, types } from '@neondatabase/serverless';

/** Kalenderdaten (date) als 'YYYY-MM-DD' lassen – nie in Zeitpunkte der Serverzeitzone umwandeln. */
const DATE_OID = 1082;
const DATE_ARRAY_OID = 1182;
types.setTypeParser(DATE_OID, (v: string) => v);
types.setTypeParser(DATE_ARRAY_OID, (v: string) => types.arrayParser(v, (x: string) => x));

export type Statement = { text: string; params?: unknown[] };

/** Minimaler Datenbankzugang: parametrisierte Abfragen und Transaktionen. In Tests: `pgliteDb()`. */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Führt mehrere Anweisungen atomar aus; liefert die Zeilen je Anweisung. */
  transaction(statements: Statement[]): Promise<Record<string, unknown>[][]>;
}

export function neonDb(url: string): Db {
  const sql = neon(url);
  return {
    async query<T>(text: string, params: unknown[] = []) {
      return (await sql.query(text, params)) as T[];
    },
    async transaction(statements: Statement[]) {
      const results = await sql.transaction((tx) => statements.map((s) => tx.query(s.text, s.params ?? [])));
      return results as Record<string, unknown>[][];
    },
  };
}
