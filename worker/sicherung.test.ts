// Tests zu sicherung.ts und wiederherstellen.mjs (Vorlagen aus dem Skill `neon`). Nach `worker/sicherung.test.ts`;
// braucht @electric-sql/pglite, tests/support/pglite-hilfe.ts und scripts/wiederherstellen.mjs.
import { gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrieren.mjs';
import { wiederherstellen, zielUrl, type Sicherung } from '../scripts/wiederherstellen.mjs';
import { pgliteDb } from '../tests/support/pglite-hilfe';
import { sichereDatenbank, sicherungErstellen, tabellenFolge, type Ablage } from './sicherung';

const quiet = () => undefined;

// Absichtlich unbequem: Tabellennamen gegen das Alphabet verknüpft, Selbstbezug, identity, serial, berechnete
// Spalte, große Zahlen, Umlaute, jsonb mit 1.0, bytea, Arrays mit NULL.
const migrationen = [
  {
    name: '001_schema.sql',
    text: `create table zeitraum (id integer generated always as identity primary key, name text not null,
  erstellt timestamptz not null default now(), tag date, betrag numeric(14,2), gross bigint, daten jsonb, bild bytea,
  liste text[], laut text generated always as (upper(name)) stored);
create table eintrag (id serial primary key, zeitraum_id integer not null references zeitraum(id),
  eltern_id integer references eintrag(id), text text);
create table anhang (id integer primary key, eintrag_id integer not null references eintrag(id), notiz text);`,
  },
];

async function quelle(): Promise<PGlite> {
  const pg = new PGlite();
  await migrate(pgliteDb(pg), migrationen, { log: quiet });
  await pg.exec(`
    insert into zeitraum (name, erstellt, tag, betrag, gross, daten, bild, liste) values
      ('Grüße "mit" ''Zitat'' 🦊', '2026-12-08T22:30:00Z', '2026-12-09', 12345678901.23, 9007199254740993,
       '{"a": 1.0, "b": [1, "x"], "c": null}', '\\x00ff10', '{a,NULL,"b c"}'),
      ('leer', '2026-01-01T00:00:00Z', null, null, null, null, null, null);
    insert into eintrag (zeitraum_id, eltern_id, text) values (1, null, 'oben'), (1, 1, 'unten'), (2, 2, 'quer');
    insert into anhang values (10, 3, 'zuletzt');
    create table _testdatenbank (seit timestamptz default now());`);
  return pg;
}

const dump = async (pg: PGlite, t: string) =>
  (await pg.query<{ j: string }>(`select coalesce(json_agg(x order by x.id)::text, '[]') as j from ${t} x`)).rows[0]!.j;

function speicher(): Ablage & { dateien: Map<string, ArrayBuffer | string> } {
  const dateien = new Map<string, ArrayBuffer | string>();
  return {
    dateien,
    async put(key, value) {
      dateien.set(key, value);
      return {};
    },
    async list({ prefix, cursor }) {
      const keys = [...dateien.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const seite = keys.slice(start, start + 2); // kleine Seiten: prüft das Weiterblättern
      const weiter = start + 2 < keys.length;
      return { objects: seite.map((key) => ({ key })), truncated: weiter, cursor: weiter ? String(start + 2) : undefined };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) dateien.delete(k);
    },
  };
}

describe('Sicherung', () => {
  it('ordnet nach Fremdschlüsseln und lässt Protokoll, Markierung und berechnete Spalten weg', async () => {
    const folge = await tabellenFolge(pgliteDb(await quelle()));
    expect(folge.map((t) => t.name)).toEqual(['zeitraum', 'eintrag', 'anhang']);
    expect(folge[0]!.spalten).not.toContain('laut');
  });

  it('Rundreise: Sicherung in leere Datenbank, alle Werte gleich, Zähler laufen weiter', async () => {
    const pg = await quelle();
    const { text, tabellen } = await sicherungErstellen(pgliteDb(pg), { jetzt: new Date('2026-12-09T03:17:00Z') });
    expect(tabellen).toEqual([
      { name: 'zeitraum', zeilen: 2 },
      { name: 'eintrag', zeilen: 3 },
      { name: 'anhang', zeilen: 1 },
    ]);
    const sicherung = JSON.parse(text) as Sicherung;
    expect(sicherung).toMatchObject({ format: 'neon-sicherung/1', erstellt: '2026-12-09T03:17:00.000Z', migrationen: ['001_schema.sql'] });
    expect(sicherung.tabellen[0]!.zeilen).toContain('9007199254740993'); // genau, nicht 9007199254740992

    const ziel = new PGlite();
    await wiederherstellen(pgliteDb(ziel), sicherung, { migrationen, log: quiet });
    for (const t of ['zeitraum', 'eintrag', 'anhang']) expect(await dump(ziel, t)).toBe(await dump(pg, t));

    await ziel.exec("insert into zeitraum (name) values ('neu'); insert into eintrag (zeitraum_id) values (3)");
    expect((await ziel.query('select max(id)::int as id from zeitraum')).rows).toEqual([{ id: 3 }]);
    expect((await ziel.query('select max(id)::int as id from eintrag')).rows).toEqual([{ id: 4 }]);
  });

  it('spielt nur in ein leeres Ziel mit gleichem Migrationsstand ein', async () => {
    const sicherung = JSON.parse((await sicherungErstellen(pgliteDb(await quelle()))).text) as Sicherung;
    const voll = await quelle();
    await expect(wiederherstellen(pgliteDb(voll), sicherung, { migrationen, log: quiet })).rejects.toThrow(/schon Zeilen/);

    const anders = new PGlite();
    await migrate(pgliteDb(anders), [...migrationen, { name: '002_x.sql', text: 'create table x (id int);' }], { log: quiet });
    await expect(wiederherstellen(pgliteDb(anders), sicherung, { migrationen, log: quiet })).rejects.toThrow(/Migrationsstand/);
    await expect(wiederherstellen(pgliteDb(new PGlite()), sicherung, { migrationen: [], log: quiet })).rejects.toThrow(/fehlen im Repo/);
  });

  it('legt Stand und letzte.json ab und löscht nur Stände älter als 30 Tage', async () => {
    const ablage = speicher();
    for (const k of ['neon/2026-11-08.json.gz', 'neon/2026-11-10.json.gz', 'neon/2026-11-09.json.gz', 'neon/notiz.txt', 'anderes/2020-01-01.json.gz']) {
      ablage.dateien.set(k, 'alt');
    }
    const bericht = await sichereDatenbank(pgliteDb(await quelle()), ablage, { jetzt: new Date('2026-12-09T03:17:00Z') });
    expect(bericht.datei).toBe('neon/2026-12-09.json.gz');
    expect(bericht.geloescht).toEqual(['neon/2026-11-08.json.gz']);
    expect([...ablage.dateien.keys()].sort()).toEqual([
      'anderes/2020-01-01.json.gz',
      'neon/2026-11-09.json.gz',
      'neon/2026-11-10.json.gz',
      'neon/2026-12-09.json.gz',
      'neon/letzte.json',
      'neon/notiz.txt',
    ]);
    const inhalt = gunzipSync(Buffer.from(ablage.dateien.get('neon/2026-12-09.json.gz') as ArrayBuffer)).toString('utf8');
    expect(JSON.parse(inhalt).tabellen).toHaveLength(3);
    expect(JSON.parse(ablage.dateien.get('neon/letzte.json') as string)).toMatchObject({
      datei: 'neon/2026-12-09.json.gz',
      tabellen: [{ name: 'zeitraum', zeilen: 2 }, { name: 'eintrag', zeilen: 3 }, { name: 'anhang', zeilen: 1 }],
    });
  });

  it('schlägt das Lesen fehl, bleibt die Ablage unverändert', async () => {
    const ablage = speicher();
    ablage.dateien.set('neon/2026-01-01.json.gz', 'alt');
    const kaputt = { query: async () => Promise.reject(new Error('Neon nicht erreichbar')) };
    await expect(sichereDatenbank(kaputt, ablage, { jetzt: new Date('2026-12-09T03:17:00Z') })).rejects.toThrow(/nicht erreichbar/);
    expect([...ablage.dateien.keys()]).toEqual(['neon/2026-01-01.json.gz']);
  });
});

describe('Ziel der Wiederherstellung', () => {
  const prod = 'postgresql://app:a@ep-prod-111111.eu-central-1.aws.neon.tech/app?sslmode=require';
  const env = (ziel: string) => ({ WIEDERHERSTELLEN_URL: ziel, DATABASE_URL_PRODUCTION: prod });

  it('neue Datenbank im Branch production: erlaubt', () => {
    const ziel = prod.replace('/app?', '/wiederherstellung_20261208?');
    expect(zielUrl(env(ziel), '/gibt/es/nicht')).toBe(ziel);
  });

  it('dieselbe Datenbank wie Produktion (auch über den Pooler): Abbruch', () => {
    const gleich = prod.replace('ep-prod-111111', 'ep-prod-111111-pooler');
    expect(() => zielUrl(env(gleich), '/gibt/es/nicht')).toThrow(/DATABASE_URL_PRODUCTION/);
  });

  it('ohne Ziel: Fehler', () => {
    expect(() => zielUrl({}, '/gibt/es/nicht')).toThrow(/WIEDERHERSTELLEN_URL fehlt/);
  });
});
