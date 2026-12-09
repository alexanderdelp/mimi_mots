/**
 * Echtes Postgres in Tests, ohne Netz und ohne Dienst – Vorlage aus dem Skill `neon` (nach pietklautdat
 * `tests/unit/worker/postgres.test.ts`). Nach `tests/support/pglite-hilfe.ts`; braucht `@electric-sql/pglite`
 * (devDependency) und `scripts/migrieren.mjs` aus dem Skill.
 *
 * Damit prüfen: die SQL-Abfragen des Workers und jede Migration – auch mit Daten im alten Format:
 *   const pg = await testDb({ bis: '001' });        // nur bis Migration 001
 *   await pg.exec("insert into … (alte Spalten) values …");
 *   await migriereRest(pg);                         // 002 ff. über die Bestandsdaten
 *   expect(await pgliteDb(pg).query('select …')).toEqual(…);
 * Worker-Code bekommt `pgliteDb(pg)` statt `neonDb(url)`.
 *
 * Unterschiede zu Neon: PGlite liefert bigint/numeric evtl. als Zahl, Neon als Text (im Code `Number(…)`);
 * der HTTP-Treiber selbst und Neon-eigene Funktionen (Neon Auth, Data API) werden nicht geprüft.
 */
import { PGlite } from '@electric-sql/pglite';
import { loadMigrations, migrate, type Migration } from '../../scripts/migrieren.mjs';

type Statement = { text: string; params?: unknown[] };

/** Wie `Db` aus worker/db.ts, ausgeführt in PGlite. */
export function pgliteDb(pg: PGlite) {
  return {
    async query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
      return (await pg.query<T>(text, params)).rows;
    },
    async transaction(statements: Statement[]): Promise<Record<string, unknown>[][]> {
      return pg.transaction(async (tx) => {
        const results: Record<string, unknown>[][] = [];
        for (const s of statements) results.push((await tx.query<Record<string, unknown>>(s.text, s.params ?? [])).rows);
        return results;
      });
    },
  };
}

const quiet = () => undefined;

/** Neue Datenbank mit allen Migrationen (oder bis einschließlich Nummer `bis`). */
export async function testDb(options: { bis?: string; migrations?: Migration[] } = {}): Promise<PGlite> {
  const all = options.migrations ?? loadMigrations();
  const bis = options.bis;
  const files = bis ? all.filter((m) => m.name.slice(0, 3) <= bis) : all;
  const pg = new PGlite();
  await migrate(pgliteDb(pg), files, { log: quiet });
  return pg;
}

/** Die übrigen Migrationen anwenden, z. B. nach dem Einfügen von Daten im alten Format. */
export async function migriereRest(pg: PGlite, migrations: Migration[] = loadMigrations()): Promise<string[]> {
  return (await migrate(pgliteDb(pg), migrations, { log: quiet })).applied;
}
