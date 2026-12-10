// Skill neon: tägliche Sicherung nach R2 mit den echten Migrationen von mimi_mots (dbmate) in PGlite.
// Die Vorlage selbst prüft worker/sicherung.test.ts; hier geht es um das, was nur mimi_mots betrifft:
// Cron im Worker, Reihenfolge der echten Tabellen, RLS (die Sicherungsrolle muss alle Zeilen sehen) und
// das Wiederherstellen nach `dbmate up` (Protokoll mit Spalte `version`).
import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dateienFuer, NEON_ATTRAPPE } from '../scripts/wiederherstellen-vorbereiten.mjs';
import { wiederherstellen, type Sicherung } from '../scripts/wiederherstellen.mjs';
import { pgliteDb } from './support/pglite-hilfe';
import { runScheduled, type Env } from '../worker/index';
import { SICHERUNG_CRON } from '../worker/werte';
import { sicherungErstellen, type Ablage } from '../worker/sicherung';

const quiet = () => undefined;

// Was Neon selbst anlegt: Rollen der Data API gibt es im Branch schon; Schema auth und neon_auth."user"
// legt die Wiederherstellung als Attrappe an (scripts/wiederherstellen-vorbereiten.mjs), dbmate sein Protokoll
const ROLLEN = 'create role authenticated; create role anonymous;';
const PROTOKOLL = 'create table schema_migrations (version varchar(128) primary key);';

/** Teil „migrate:up“ jeder dbmate-Migration, wie `npm run db:migrate` sie einspielt. */
function migrationen(): { version: string; up: string }[] {
  const dir = 'db/migrations';
  return readdirSync(dir)
    .filter((f) => /^\d{14}_.+\.sql$/.test(f))
    .sort()
    .map((f) => {
      const text = readFileSync(`${dir}/${f}`, 'utf8');
      return {
        version: f.slice(0, 14),
        up: text.split('-- migrate:down')[0]!.split('-- migrate:up')[1]!,
      };
    });
}

/** Leere Datenbank wie ein neuer Neon-Branch nach `dbmate up`. */
async function dbmateUp(): Promise<PGlite> {
  const pg = new PGlite();
  await pg.exec(ROLLEN + PROTOKOLL);
  for (const text of NEON_ATTRAPPE) await pg.exec(text);
  for (const m of migrationen()) {
    await pg.exec(m.up);
    await pg.query('insert into schema_migrations (version) values ($1)', [m.version]);
  }
  return pg;
}

const KONTO = '7d0a3f8e-1111-4c2b-9a55-000000000001';
const KIND = '0f6c2a4b-2222-4d3e-8b66-000000000002';

/** Testdaten wie aus der App: ein freigegebenes Konto, ein Kind, zwei Wörter (eins zurückgesetzt). */
async function mitDaten(): Promise<PGlite> {
  const pg = await dbmateUp();
  await pg.exec(`
    insert into allowed_emails values ('test@example.org');
    insert into neon_auth."user" values ('${KONTO}', 'test@example.org', true, false);
    insert into children (id, owner, name, data, created_at, changed_at) values
      ('${KIND}', '${KONTO}', 'Lina', '{"garden": {"flowers": []}, "minutes": 5}',
       '2026-12-01T08:00:00Z', '2026-12-08T17:30:00.123456Z');
    insert into word_progress (child_id, mode, language, word_id, box, seen, last_seen_at, deleted, changed_at)
    values
      ('${KIND}', 'speak', 'fr', 'chat', 3, 7, '2026-12-08T17:29:00Z', false, '2026-12-08T17:29:00Z'),
      ('${KIND}', 'listen', 'ja', 'inu', 0, 1, '2026-12-02T09:00:00Z', true, '2026-12-03T09:00:00Z');`);
  return pg;
}

function speicher(): Ablage & { dateien: Map<string, ArrayBuffer | string> } {
  const dateien = new Map<string, ArrayBuffer | string>();
  return {
    dateien,
    async put(key, value) {
      dateien.set(key, value);
      return {};
    },
    async list({ prefix }) {
      const keys = [...dateien.keys()].filter((k) => k.startsWith(prefix));
      return { objects: keys.map((key) => ({ key })), truncated: false };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) dateien.delete(k);
    },
  };
}

const env = (extra: Partial<Env> = {}): Env => ({
  ASSETS: { fetch: async () => new Response('asset') },
  NEON_AUTH_URL: 'https://auth.example/neondb/auth',
  NEON_DATA_URL: 'https://data.example/neondb/rest/v1',
  NEON_AUTH_ORIGIN: 'https://mimimots.bytekaska.de',
  ...extra,
});

/** Inhalt einer Tabelle ohne `synced_at` – das setzt der Trigger beim Einspielen neu (siehe unten). */
const tabelle = async (pg: PGlite, name: string) =>
  (
    await pg.query<{ j: string }>(
      `select coalesce(json_agg(to_jsonb(x) - 'synced_at' order by x::text)::text, '[]') as j from ${name} x`,
    )
  ).rows[0]!.j;

afterEach(() => vi.restoreAllMocks());

describe('Sicherung mimi_mots', () => {
  it('Cron sichert alle Tabellen der App, Kinder vor dem Lernstand, ohne Protokoll', async () => {
    const pg = await mitDaten();
    const ablage = speicher();
    vi.spyOn(console, 'log').mockImplementation(quiet);
    const bericht = await runScheduled(
      SICHERUNG_CRON,
      env({ SICHERUNG: ablage, SICHERUNG_DATABASE_URL: 'postgresql://x' }),
      () => pgliteDb(pg),
    );
    expect(bericht?.tabellen).toEqual([
      { name: 'allowed_emails', zeilen: 1 },
      { name: 'children', zeilen: 1 },
      { name: 'word_progress', zeilen: 2 },
    ]);
    const letzte = JSON.parse(ablage.dateien.get('neon/letzte.json') as string);
    expect(letzte.datei).toBe(bericht!.datei);
    const inhalt = gunzipSync(Buffer.from(ablage.dateien.get(bericht!.datei) as ArrayBuffer));
    const sicherung = JSON.parse(inhalt.toString('utf8')) as Sicherung;
    // Stand der Migrationen (dbmate: Spalte version) – zum Wiederherstellen nach `dbmate up`
    expect(sicherung.migrationen).toEqual(migrationen().map((m) => m.version));
  });

  it('anderer Cron, Vorschau oder lokal ohne Einrichtung: nichts passiert, kein Absturz', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(quiet);
    const connect = vi.fn();
    expect(await runScheduled('0 * * * *', env(), connect)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(await runScheduled(SICHERUNG_CRON, env({ SICHERUNG: speicher() }), connect)).toBeNull();
    expect(
      await runScheduled(SICHERUNG_CRON, env({ SICHERUNG_DATABASE_URL: 'x' }), connect),
    ).toBeNull();
    expect(connect).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('Fehler beim Sichern: Lauf schlägt sichtbar fehl, die Ablage bleibt unverändert', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(quiet);
    const ablage = speicher();
    ablage.dateien.set('neon/2026-12-01.json.gz', 'alt');
    const kaputt = { query: async () => Promise.reject(new Error('Neon schläft zu fest')) };
    await expect(
      runScheduled(
        SICHERUNG_CRON,
        env({ SICHERUNG: ablage, SICHERUNG_DATABASE_URL: 'postgresql://x' }),
        () => kaputt,
      ),
    ).rejects.toThrow(/schläft/);
    expect(error).toHaveBeenCalled();
    expect([...ablage.dateien.keys()]).toEqual(['neon/2026-12-01.json.gz']);
  });

  it('RLS: eine Rolle ohne BYPASSRLS sichert leere Tabellen – die Sicherungsrolle sieht alles', async () => {
    const pg = await mitDaten();
    await pg.exec(`
      create role ohne_bypass; create role mit_bypass bypassrls;
      grant usage on schema public to ohne_bypass, mit_bypass;
      grant select on all tables in schema public to ohne_bypass, mit_bypass;`);
    const zeilen = async (rolle: string) => {
      await pg.exec(`set role ${rolle}`);
      try {
        return (await sicherungErstellen(pgliteDb(pg))).tabellen.map((t) => t.zeilen);
      } finally {
        await pg.exec('reset role');
      }
    };
    expect(await zeilen('ohne_bypass')).toEqual([0, 0, 0]); // still leer – genau der Fehler
    expect(await zeilen('mit_bypass')).toEqual([1, 1, 2]);
  });

  it('Wiederherstellen: erst dbmate up in einen leeren Branch, dann die Sicherung – alles gleich', async () => {
    const quelle = await mitDaten();
    const sicherung = JSON.parse((await sicherungErstellen(pgliteDb(quelle))).text) as Sicherung;
    const ziel = await dbmateUp();
    await wiederherstellen(pgliteDb(ziel), sicherung, { migrationen: [], log: quiet });
    for (const t of ['allowed_emails', 'children', 'word_progress']) {
      expect(await tabelle(ziel, t), t).toBe(await tabelle(quelle, t));
    }
    // synced_at (Merkpunkt fürs Abholen) bekommt die Zeit des Einspielens: Geräte holen nach einem
    // Umstellen auf den wiederhergestellten Branch alles neu ab und gleichen nach changed_at ab
    const neu = await ziel.query<{ n: number }>(
      `select count(*)::int as n from children c where c.synced_at > $1`,
      [sicherung.erstellt],
    );
    expect(neu.rows[0]!.n).toBe(1);
    // vorbereiten: genau die Migrationen der Sicherung, keine späteren
    expect(dateienFuer(sicherung.migrationen!)).toEqual(
      readdirSync('db/migrations')
        .filter((f) => f.endsWith('.sql'))
        .sort(),
    );
    expect(() => dateienFuer(['20990101000000'])).toThrow(/fehlen im Repo/);
    expect(
      dateienFuer(['20261129120000'], ['20261129120000_a.sql', '20261129220000_b.sql']),
    ).toEqual(['20261129120000_a.sql']);
    // ohne dbmate up (kein Protokoll) bricht es ab, statt Tabellen anzulegen
    const leer = new PGlite();
    await expect(
      wiederherstellen(pgliteDb(leer), sicherung, { migrationen: [], log: quiet }),
    ).rejects.toThrow(/fehlen im Repo/);
  });
});
