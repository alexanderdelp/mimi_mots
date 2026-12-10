// mimi_mots: migrieren.mjs neben dem Protokoll von dbmate (Abweichung von der Vorlage, siehe Kopf von migrieren.mjs).
// Die Neon-Datenbanken führen schema_migrations(version) von dbmate; das Skript darf dort nichts anlegen oder ergänzen.
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { migrate } from './migrieren.mjs';

const quiet = () => undefined;

function executor(pg: PGlite) {
  return {
    query: async (text: string, params: unknown[] = []) =>
      (await pg.query<Record<string, unknown>>(text, params)).rows,
    transaction: (items: { text: string; params?: unknown[] }[]) =>
      pg.transaction(async (tx) => {
        for (const s of items) await tx.query(s.text, s.params ?? []);
      }),
  };
}

const m1 = { name: '20261129120000_konto.sql', text: 'create table konto (id int primary key);' };

/** Wie dbmate es anlegt, mit den beiden echten Versionen. */
async function dbmateProtokoll(): Promise<PGlite> {
  const pg = new PGlite();
  await pg.exec(`create table schema_migrations (version varchar(128) primary key);
    insert into schema_migrations (version) values ('20261129120000'), ('20261129220000');`);
  return pg;
}

async function spalten(pg: PGlite) {
  const r = await pg.query<{ column_name: string }>(
    "select column_name from information_schema.columns where table_name = 'schema_migrations' order by 1",
  );
  return r.rows.map((x) => x.column_name);
}

describe('migrate mit dem Protokoll von dbmate', () => {
  it('--dry-run bricht ab und ändert nichts', async () => {
    const pg = await dbmateProtokoll();
    await expect(migrate(executor(pg), [m1], { dryRun: true, log: quiet })).rejects.toThrow(
      /dbmate.*db:migrate/,
    );
    expect(await spalten(pg)).toEqual(['version']);
  });

  it('ohne --dry-run bricht es ebenso ab: keine Spalte checksum, keine Migration', async () => {
    const pg = await dbmateProtokoll();
    await expect(migrate(executor(pg), [m1], { log: quiet })).rejects.toThrow(/dbmate/);
    expect(await spalten(pg)).toEqual(['version']);
    expect((await pg.query("select to_regclass('konto') as t")).rows).toEqual([{ t: null }]);
    expect((await pg.query('select count(*)::int as n from schema_migrations')).rows).toEqual([
      { n: 2 },
    ]);
  });
});
