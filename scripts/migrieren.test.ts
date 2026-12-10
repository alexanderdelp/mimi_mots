// Tests zu migrieren.mjs (Vorlage aus dem Skill `neon`). Nach `scripts/migrieren.test.ts`; braucht @electric-sql/pglite.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { checksum, describeTarget, loadMigrations, migrate, parseArgs, statements, urlFor } from './migrieren.mjs';

const quiet = () => undefined;

function executor(pg: PGlite) {
  return {
    query: async (text: string, params: unknown[] = []) => (await pg.query<Record<string, unknown>>(text, params)).rows,
    transaction: (items: { text: string; params?: unknown[] }[]) =>
      pg.transaction(async (tx) => {
        for (const s of items) await tx.query(s.text, s.params ?? []);
      }),
  };
}

const dirs: string[] = [];
function tempDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'migrieren-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('statements', () => {
  it('trennt an „;“ am Zeilenende und entfernt Kommentare', () => {
    const text = '-- Kopf\ncreate table a (x int); -- Ende\n\ninsert into a values (1),\n  (2);\n';
    expect(statements(text)).toEqual(['create table a (x int)', 'insert into a values (1),\n  (2)']);
  });

  it('lehnt $$-Körper ab', () => {
    expect(() => statements('create function f() returns int as $$ select 1; $$ language sql;', '002_f.sql')).toThrow(/002_f\.sql.*dbmate/);
  });
});

describe('loadMigrations', () => {
  it('sortiert und ignoriert andere Dateien', () => {
    const dir = tempDir({ '002_b.sql': 'b', '001_a.sql': 'a', 'README.md': 'x', '003_c.sql.bak': 'x' });
    expect(loadMigrations(dir).map((m) => m.name)).toEqual(['001_a.sql', '002_b.sql']);
  });

  it('doppelte Nummern sind ein Fehler', () => {
    const dir = tempDir({ '001_a.sql': 'a', '001_b.sql': 'b' });
    expect(() => loadMigrations(dir)).toThrow(/001 doppelt/);
  });
});

describe('migrate (PGlite)', () => {
  const m1 = { name: '001_konto.sql', text: 'create table konto (id int primary key, name text not null);' };
  const m2 = { name: '002_mail.sql', text: 'alter table konto add column mail text;\nupdate konto set mail = name;' };

  it('wendet an, protokolliert mit Prüfsumme und tut beim zweiten Mal nichts', async () => {
    const pg = new PGlite();
    const db = executor(pg);
    expect((await migrate(db, [m1], { log: quiet })).applied).toEqual(['001_konto.sql']);
    await pg.exec("insert into konto values (1, 'Anna')");
    expect((await migrate(db, [m1, m2], { log: quiet })).applied).toEqual(['002_mail.sql']);
    expect((await migrate(db, [m1, m2], { log: quiet })).pending).toEqual([]);
    expect((await pg.query('select mail from konto')).rows).toEqual([{ mail: 'Anna' }]);
    const log = (await pg.query<{ name: string; checksum: string }>('select name, checksum from schema_migrations order by name')).rows;
    expect(log).toEqual([
      { name: '001_konto.sql', checksum: checksum(m1.text) },
      { name: '002_mail.sql', checksum: checksum(m2.text) },
    ]);
  });

  it('--dry-run ändert nichts', async () => {
    const pg = new PGlite();
    const lines: string[] = [];
    const result = await migrate(executor(pg), [m1], { dryRun: true, log: (l) => lines.push(l) });
    expect(result).toEqual({ pending: ['001_konto.sql'], applied: [] });
    expect(lines.join('\n')).toMatch(/ausstehend: 001_konto\.sql/);
    expect((await pg.query("select to_regclass('konto') as t")).rows).toEqual([{ t: null }]);
    expect((await pg.query("select to_regclass('schema_migrations') as t")).rows).toEqual([{ t: null }]);
  });

  it('--dry-run ergänzt auch ein altes Protokoll nicht (keine Spalte checksum)', async () => {
    const pg = new PGlite();
    await pg.exec(`create table schema_migrations (name text primary key, applied_at timestamptz not null default now());
      insert into schema_migrations (name) values ('001_konto.sql');`);
    const result = await migrate(executor(pg), [m1, m2], { dryRun: true, log: quiet });
    expect(result.pending).toEqual(['002_mail.sql']);
    const cols = await pg.query("select column_name from information_schema.columns where table_name = 'schema_migrations' order by 1");
    expect(cols.rows).toEqual([{ column_name: 'applied_at' }, { column_name: 'name' }]);
  });

  it('eine fehlerhafte Migration hinterlässt nichts', async () => {
    const pg = new PGlite();
    const kaputt = { name: '001_kaputt.sql', text: 'create table a (x int);\ninsert into gibtsnicht values (1);' };
    await expect(migrate(executor(pg), [kaputt], { log: quiet })).rejects.toThrow();
    expect((await pg.query("select to_regclass('a') as t")).rows).toEqual([{ t: null }]);
    expect((await pg.query('select count(*)::int as n from schema_migrations')).rows).toEqual([{ n: 0 }]);
  });

  it('meldet eine nach dem Einspielen geänderte Datei', async () => {
    const pg = new PGlite();
    await migrate(executor(pg), [m1], { log: quiet });
    const geaendert = { ...m1, text: m1.text.replace('name text', 'name varchar') };
    await expect(migrate(executor(pg), [geaendert], { log: quiet })).rejects.toThrow(/001_konto\.sql.*neue Migration/);
  });

  it('übernimmt ein altes Protokoll ohne Prüfsumme (kalender, pietklautdat)', async () => {
    const pg = new PGlite();
    await pg.exec(`create table schema_migrations (name text primary key, applied_at timestamptz not null default now());
      insert into schema_migrations (name) values ('001_konto.sql');
      create table konto (id int primary key, name text not null);`);
    expect((await migrate(executor(pg), [m1, m2], { log: quiet })).applied).toEqual(['002_mail.sql']);
  });
});

describe('Ziel und Argumente', () => {
  const url = 'postgresql://app:geheim@ep-cool-name-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

  it('zeigt Endpunkt und Datenbank, nie Benutzer oder Passwort', () => {
    const text = describeTarget(url);
    expect(text).toBe('ep-cool-name-123456-pooler/neondb');
    expect(text).not.toMatch(/geheim|app/);
  });

  it('nimmt die Adresse der Stufe aus der Umgebung, sonst aus neon.env (mit Anführungszeichen)', () => {
    const dir = tempDir({ 'neon.env': `DATABASE_URL_PREVIEW="${url}"\nexport NEON_TEST_URL='postgresql://t@h/x'\n` });
    const file = join(dir, 'neon.env');
    expect(urlFor('vorschau', {}, file)).toBe(url);
    expect(urlFor('test', {}, file)).toBe('postgresql://t@h/x');
    expect(urlFor('vorschau', { DATABASE_URL_PREVIEW: 'postgresql://env@h/y' }, file)).toBe('postgresql://env@h/y');
  });

  it('ohne Stufe oder Adresse: Fehler ohne Werte', () => {
    expect(() => urlFor(undefined, {}, '/gibt/es/nicht')).toThrow(/--stufe/);
    expect(() => urlFor('produktion', {}, '/gibt/es/nicht')).toThrow(/DATABASE_URL_PRODUCTION fehlt/);
  });

  it('Produktion nur mit --gesichert, --dry-run immer', () => {
    expect(() => parseArgs(['--stufe', 'produktion'])).toThrow(/Snapshot/);
    expect(parseArgs(['--stufe', 'produktion', '--dry-run'])).toEqual({ stufe: 'produktion', dryRun: true });
    expect(parseArgs(['--stufe', 'produktion', '--gesichert'])).toEqual({ stufe: 'produktion', dryRun: false });
    expect(parseArgs(['--stufe', 'vorschau'])).toEqual({ stufe: 'vorschau', dryRun: false });
  });
});
