// Typen zu wiederherstellen.mjs (Vorlage aus dem Skill `neon`).
import type { Migration, MigrationDb } from './migrieren.mjs';

export const FORMAT: 'neon-sicherung/1';
export type Sicherung = {
  format: 'neon-sicherung/1';
  erstellt: string;
  schema?: string;
  migrationen?: string[];
  /** Reihenfolge der Fremdschlüssel; `zeilen` ist JSON-Text (Array der Zeilen). */
  tabellen: { name: string; spalten: string[]; zeilen: string }[];
};
export function leseSicherung(datei: string): Sicherung;
export function wiederherstellen(
  db: MigrationDb,
  sicherung: Sicherung,
  options?: { migrationen?: Migration[]; log?: (line: string) => void },
): Promise<{ tabellen: string[] }>;
export function zielUrl(env?: Record<string, string | undefined>, file?: string): string;
