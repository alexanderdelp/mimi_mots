// Typen zu migrieren.mjs (Vorlage aus dem Skill `neon`), damit Tests es ohne @ts-expect-error importieren.
export type Stufe = 'produktion' | 'vorschau' | 'test';
export type Migration = { name: string; text: string };
export type Statement = { text: string; params?: unknown[] };
/** Passt zu `Db` aus worker/db.ts und zu `pgliteDb()` aus tests/support/pglite-hilfe.ts. */
export interface MigrationDb {
  query(text: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  transaction(statements: Statement[]): Promise<unknown>;
}
export const STUFEN: Record<Stufe, string>;
export function statements(text: string, name?: string): string[];
export function checksum(text: string): string;
export function loadMigrations(dir?: string): Migration[];
export function plan(
  applied: Map<string, string | null>,
  files: Migration[],
): { pending: Migration[]; changed: Migration[] };
export function migrate(
  db: MigrationDb,
  files: Migration[],
  options?: { dryRun?: boolean; log?: (line: string) => void },
): Promise<{ pending: string[]; applied: string[] }>;
export function describeTarget(url: string): string;
export function endpointOf(url: string): string;
export function sameDatabase(a: string, b: string): boolean;
export function neonEnvFile(): string;
export function readSetting(key: string, env?: Record<string, string | undefined>, file?: string): string | undefined;
export function urlFor(stufe: string | undefined, env?: Record<string, string | undefined>, file?: string): string;
export function parseArgs(args: string[]): { stufe: string | undefined; dryRun: boolean };
