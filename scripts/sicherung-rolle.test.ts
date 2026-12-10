// Tests zu sicherung-rolle.mjs: Rolle der Sicherung sieht alle Zeilen (BYPASSRLS), darf nur lesen.
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { anweisungen, parseArgs, passwort, rollenUrl, setzeWert } from './sicherung-rolle.mjs';

describe('Rolle für die Sicherung', () => {
  it('Produktion nur mit --gesichert, die Stufe ist Pflicht', () => {
    expect(parseArgs(['--stufe', 'vorschau'])).toEqual({ stufe: 'vorschau' });
    expect(() => parseArgs([])).toThrow(/--stufe/);
    expect(() => parseArgs(['--stufe', 'produktion'])).toThrow(/Freigabe/);
    expect(parseArgs(['--stufe', 'produktion', '--gesichert'])).toEqual({ stufe: 'produktion' });
  });

  it('Passwort: 32 Buchstaben und Ziffern, jedes Mal anders', () => {
    const a = passwort();
    expect(a).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(passwort()).not.toBe(a);
  });

  it('nimmt keine Namen oder Passwörter an, die das SQL verändern könnten', () => {
    expect(() => anweisungen("x'; drop table children; --", passwort(), 'eigner')).toThrow();
    expect(() => anweisungen('sicherung_rolle', "abc'", 'eigner')).toThrow();
  });

  it('in Postgres: sieht trotz RLS alle Zeilen, darf nichts ändern; erneut aufrufbar', async () => {
    const pg = new PGlite();
    await pg.exec(`
      create role eigner;
      grant create on schema public to eigner;
      create table children (id int primary key, owner text);
      alter table children owner to eigner;
      alter table children enable row level security;
      insert into children values (1, 'a'), (2, 'b');`);
    for (let i = 0; i < 2; i++) {
      for (const text of anweisungen('sicherung_rolle', passwort(), 'eigner')) await pg.exec(text);
    }
    // eine spätere Migration des Eigentümers: neue Tabelle ist gleich lesbar
    await pg.exec(
      `set role eigner; create table neu (id int); insert into neu values (1); reset role;`,
    );
    await pg.exec('set role sicherung_rolle');
    expect((await pg.query('select count(*)::int as n from children')).rows).toEqual([{ n: 2 }]);
    expect((await pg.query('select count(*)::int as n from neu')).rows).toEqual([{ n: 1 }]);
    await expect(pg.exec("insert into children values (3, 'c')")).rejects.toThrow(/permission/);
    await expect(pg.exec('delete from children')).rejects.toThrow(/permission/);
  });

  it('als Nicht-Superuser wie neondb_owner bei Neon: anlegen und erneut aufrufen (neues Passwort)', async () => {
    // Postgres 16+: NOSUPERUSER in ALTER ROLE dürfen nur Superuser angeben – auf einem Neon-Branch
    // (Kinder erben die Rolle samt Passwort) scheiterte der zweite Aufruf daran
    const pg = new PGlite();
    await pg.exec(`
      create role verwalter createrole createdb bypassrls;
      grant create on schema public to verwalter;
      set role verwalter;
      create table children (id int primary key, owner text);
      alter table children enable row level security;
      insert into children values (1, 'a');`);
    for (let i = 0; i < 2; i++) {
      for (const text of anweisungen('sicherung_rolle', passwort(), 'verwalter'))
        await pg.exec(text);
    }
    await pg.exec('reset role; set role sicherung_rolle');
    expect((await pg.query('select count(*)::int as n from children')).rows).toEqual([{ n: 1 }]);
  });

  it('Adresse: nur Rolle und Passwort ausgetauscht', () => {
    const url = rollenUrl(
      'postgresql://eigner:geheim@ep-x.c-7.eu-central-1.aws.neon.tech/neondb?sslmode=require',
      'r',
      'P4ss',
    );
    expect(url).toBe(
      'postgresql://r:P4ss@ep-x.c-7.eu-central-1.aws.neon.tech/neondb?sslmode=require',
    );
  });

  it('neon.env: Wert ersetzen oder anhängen, andere Zeilen bleiben, Modus 600', () => {
    const datei = join(mkdtempSync(join(tmpdir(), 'rolle-')), 'neon.env');
    writeFileSync(datei, 'A=1\nSICHERUNG_URL_VORSCHAU="alt"\n');
    setzeWert(datei, 'SICHERUNG_URL_VORSCHAU', 'neu');
    setzeWert(datei, 'SICHERUNG_URL_TEST', 'test');
    expect(readFileSync(datei, 'utf8')).toBe(
      'A=1\nSICHERUNG_URL_VORSCHAU="neu"\nSICHERUNG_URL_TEST="test"\n',
    );
    expect(statSync(datei).mode & 0o777).toBe(0o600);
  });
});
