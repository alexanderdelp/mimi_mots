#!/usr/bin/env node
/**
 * Sicherung aus R2 in einen neuen, leeren Neon-Branch einspielen – Vorlage aus dem Skill `neon`. Nach
 * `scripts/wiederherstellen.mjs`, neben `migrieren.mjs`; dazu `wiederherstellen.d.mts`.
 *
 *   npx wrangler r2 object get <bucket>/neon/2026-12-08.json.gz --remote --file <scratch>/sicherung.json.gz
 *   WIEDERHERSTELLEN_URL=… node scripts/wiederherstellen.mjs <scratch>/sicherung.json.gz
 *
 * Ziel: WIEDERHERSTELLEN_URL aus der Umgebung oder aus ~/.config/<projekt>/neon.env – eine neue, leere
 * Datenbank (z. B. `create database wiederherstellung_20261208` im Branch `production`; ein neuer Branch ist
 * nie leer, er kopiert die Daten). Abbruch, wenn es dieselbe Datenbank wie Produktion oder Vorschau ist oder
 * eine der Tabellen schon Zeilen hat. Nie direkt in Produktion: Daten prüfen, dann mit Alex entscheiden
 * (Produktion umstellen oder einzelne Datensätze übernehmen).
 *
 * Schema: Hat das Ziel kein Protokoll (schema_migrations), spielt das Skript genau die Migrationen der
 * Sicherung aus migrations/ ein. Sonst müssen die Protokolle gleich sein (dbmate-Projekte: vorher `dbmate up`
 * bis zum Stand der Sicherung). Ohne Protokoll in der Sicherung (z. B. schema.sql) müssen die Tabellen schon
 * da sein.
 * Danach: Zeilen je Tabelle in der Reihenfolge der Sicherung, Zähler (serial/identity) auf den Höchstwert.
 * Alles in einer Transaktion.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describeTarget, loadMigrations, migrate, readSetting, sameDatabase } from './migrieren.mjs';

export const FORMAT = 'neon-sicherung/1';
const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;

/** Sicherung aus einer Datei (.json.gz oder .json). */
export function leseSicherung(datei) {
  const roh = readFileSync(datei);
  const text = roh[0] === 0x1f && roh[1] === 0x8b ? gunzipSync(roh).toString('utf8') : roh.toString('utf8');
  const sicherung = JSON.parse(text);
  if (sicherung.format !== FORMAT) throw new Error(`unbekanntes Format: ${sicherung.format}`);
  return sicherung;
}

async function protokoll(db, schema) {
  const cols = await db.query(
    `select column_name::text as c from information_schema.columns where table_schema = $1 and table_name = 'schema_migrations'`,
    [schema],
  );
  const spalte = cols.some((r) => r.c === 'name') ? 'name' : cols.some((r) => r.c === 'version') ? 'version' : null;
  if (!spalte) return null;
  return (await db.query(`select ${spalte}::text as m from ${ident(schema)}.schema_migrations order by 1`)).map((r) => String(r.m));
}

/**
 * Spielt die Sicherung ein. `db`: { query, transaction([{ text, params }]) } wie in migrieren.mjs.
 * `migrationen`: Dateien für ein Ziel ohne Protokoll (Vorgabe: migrations/, erst bei Bedarf gelesen).
 */
export async function wiederherstellen(db, sicherung, { migrationen, log = console.log } = {}) {
  if (sicherung.format !== FORMAT) throw new Error(`unbekanntes Format: ${sicherung.format}`);
  const schema = sicherung.schema ?? 'public';
  const soll = sicherung.migrationen ?? [];

  const ist = await protokoll(db, schema);
  if (ist === null && soll.length) {
    const files = (migrationen ?? loadMigrations()).filter((m) => soll.includes(m.name));
    const fehlen = soll.filter((n) => !files.some((f) => f.name === n));
    if (fehlen.length) throw new Error(`Migrationen der Sicherung fehlen im Repo: ${fehlen.join(', ')}`);
    log(`Ziel ohne Schema: spiele ${files.length} Migrationen der Sicherung ein`);
    await migrate(db, files, { log });
  } else if (ist !== null && soll.length && ist.join('\n') !== [...soll].sort().join('\n')) {
    throw new Error(`Ziel hat einen anderen Migrationsstand (Ziel ${ist.length}, Sicherung ${soll.length}) – leeren Branch nehmen`);
  }

  const statements = [];
  for (const t of sicherung.tabellen) {
    const quelle = `${ident(schema)}.${ident(t.name)}`;
    const [da] = await db.query('select to_regclass($1) is not null as da', [quelle]);
    if (!da?.da) throw new Error(`Tabelle ${t.name} fehlt im Ziel`);
    const [voll] = await db.query(`select exists (select 1 from ${quelle}) as voll`);
    if (voll?.voll) throw new Error(`Tabelle ${t.name} hat schon Zeilen – nur in einen leeren Branch einspielen`);
    const spalten = t.spalten.map(ident).join(', ');
    statements.push({
      text: `insert into ${quelle} (${spalten}) overriding system value
             select ${spalten} from json_populate_recordset(null::${quelle}, $1::json)`,
      params: [t.zeilen],
    });
    const zaehler = await db.query(
      `select a.attname::text as spalte, pg_get_serial_sequence($1::text, a.attname) as seq from pg_attribute a
       where a.attrelid = $1::text::regclass and a.attnum > 0 and not a.attisdropped`,
      [quelle],
    );
    for (const z of zaehler.filter((r) => r.seq)) {
      statements.push({
        text: `select setval($1::regclass, coalesce((select max(${ident(z.spalte)}) from ${quelle}), 0) + 1, false)`,
        params: [z.seq],
      });
    }
  }
  await db.transaction(statements);
  const zeilen = sicherung.tabellen.map((t) => `${t.name} ${JSON.parse(t.zeilen).length}`);
  log(`eingespielt (Stand ${sicherung.erstellt}): ${zeilen.join(', ') || 'keine Tabellen'}`);
  return { tabellen: sicherung.tabellen.map((t) => t.name) };
}

/** Ziel aus WIEDERHERSTELLEN_URL; nie dieselbe Datenbank wie Produktion oder Vorschau. */
export function zielUrl(env = process.env, file = undefined) {
  const url = readSetting('WIEDERHERSTELLEN_URL', env, file);
  if (!url) throw new Error('WIEDERHERSTELLEN_URL fehlt (Umgebung oder neon.env) – Adresse einer neuen, leeren Datenbank');
  for (const key of ['DATABASE_URL_PRODUCTION', 'DATABASE_URL_PREVIEW', 'DATABASE_URL']) {
    const andere = readSetting(key, env, file);
    if (andere && sameDatabase(andere, url)) throw new Error(`WIEDERHERSTELLEN_URL ist dieselbe Datenbank wie ${key} – Abbruch`);
  }
  return url;
}

async function main() {
  const datei = process.argv[2];
  if (!datei) throw new Error('Aufruf: node scripts/wiederherstellen.mjs <sicherung.json.gz>');
  const sicherung = leseSicherung(datei);
  const url = zielUrl();
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  const db = {
    query: (text, params = []) => sql.query(text, params),
    transaction: (items) => sql.transaction((tx) => items.map((s) => tx.query(s.text, s.params ?? []))),
  };
  console.log(`Ziel: ${describeTarget(url)}`);
  await wiederherstellen(db, sicherung);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`Wiederherstellen abgebrochen: ${err instanceof Error ? err.message : String(err)}`); // nie die Adresse
    process.exit(1);
  });
}
