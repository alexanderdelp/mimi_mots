#!/usr/bin/env node
// Skill neon: Rolle für die tägliche Sicherung nach R2 einrichten bzw. ihr Passwort erneuern.
// Die Rolle darf nur lesen, sieht dank BYPASSRLS aber alle Zeilen – sonst sichert sie trotz RLS
// still leere Tabellen. Danach vergleicht das Skript die Zeilenzahlen als Eigentümer und als Rolle.
//
//   node scripts/sicherung-rolle.mjs --stufe vorschau
//   node scripts/sicherung-rolle.mjs --stufe produktion --gesichert   # nur mit Freigabe von Alex
//
// Aus ~/.config/mimi_mots/neon.env (nie ausgegeben, nie als Argument): die Adresse der Stufe als
// Eigentümer (DATABASE_URL_PRODUCTION, DATABASE_URL_PREVIEW, NEON_TEST_URL) und SICHERUNG_ROLLE (Name
// der Rolle; steht bewusst nicht im öffentlichen Repo). Ergebnis: SICHERUNG_URL_<STUFE> in neon.env.
// Weiter mit (Wert nur über stdin):
//   wrangler secret put SICHERUNG_DATABASE_URL   # Produktion
//   .dev.vars: SICHERUNG_DATABASE_URL=…            # lokal (wrangler dev --test-scheduled)
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describeTarget, neonEnvFile, readSetting, urlFor } from './migrieren.mjs';

export const SCHLUESSEL = {
  produktion: 'SICHERUNG_URL_PRODUKTION',
  vorschau: 'SICHERUNG_URL_VORSCHAU',
  test: 'SICHERUNG_URL_TEST',
};
const NAME = /^[a-z_][a-z0-9_]{2,62}$/;

/** Argumente prüfen; Produktion nur ausdrücklich (`--gesichert` = Freigabe liegt vor). */
export function parseArgs(args) {
  const i = args.indexOf('--stufe');
  const stufe = i >= 0 ? args[i + 1] : undefined;
  if (!(stufe in SCHLUESSEL)) throw new Error('--stufe muss produktion, vorschau oder test sein');
  if (stufe === 'produktion' && !args.includes('--gesichert')) {
    throw new Error('Produktion nur mit Freigabe von Alex – dann mit --gesichert aufrufen');
  }
  return { stufe };
}

/** Passwort nur aus Buchstaben und Ziffern (SQL ohne Maskierung), 32 Zeichen ≈ 190 Bit. */
export function passwort(bytes = randomBytes(48)) {
  const zeichen = bytes.toString('base64').replace(/[^A-Za-z0-9]/g, '');
  if (zeichen.length < 32) return passwort();
  return zeichen.slice(0, 32);
}

/** Anweisungen: Rolle anlegen oder Passwort erneuern, nur lesen, alle Zeilen trotz RLS. */
export function anweisungen(rolle, kennwort, eigentuemer) {
  if (!NAME.test(rolle)) throw new Error('SICHERUNG_ROLLE: nur a–z, 0–9 und _');
  if (!NAME.test(eigentuemer)) throw new Error('Eigentümer der Tabellen: unerwarteter Name');
  if (!/^[A-Za-z0-9]{32,}$/.test(kennwort)) throw new Error('Passwort: unerwartete Zeichen');
  return [
    `do $do$ begin
       if exists (select from pg_roles where rolname = '${rolle}') then
         -- ohne NOSUPERUSER: das dürfen in ALTER ROLE nur Superuser angeben (Postgres 16+)
         alter role ${rolle} with login nocreatedb nocreaterole bypassrls password '${kennwort}';
       else
         create role ${rolle} with login nosuperuser nocreatedb nocreaterole bypassrls password '${kennwort}';
       end if;
     end $do$`,
    `grant usage on schema public to ${rolle}`,
    `grant select on all tables in schema public to ${rolle}`,
    // neue Tabellen aus späteren Migrationen (die der Eigentümer anlegt) gleich mit
    `alter default privileges for role ${eigentuemer} in schema public grant select on tables to ${rolle}`,
  ];
}

/** Adresse wie die des Eigentümers, nur mit Rolle und Passwort der Sicherung. */
export function rollenUrl(url, rolle, kennwort) {
  const u = new URL(url);
  u.username = rolle;
  u.password = kennwort;
  return u.toString();
}

/** Setzt `key=wert` in einer env-Datei (ersetzt oder hängt an), Modus 600. */
export function setzeWert(datei, key, wert) {
  const zeilen = existsSync(datei) ? readFileSync(datei, 'utf8').split('\n') : [];
  const zeile = `${key}="${wert}"`;
  const i = zeilen.findIndex((l) => l.replace(/^export\s+/, '').startsWith(`${key}=`));
  if (i >= 0) zeilen[i] = zeile;
  else {
    if (zeilen.length && zeilen.at(-1) === '') zeilen.pop();
    zeilen.push(zeile, '');
  }
  writeFileSync(datei, zeilen.join('\n'), { mode: 0o600 });
  chmodSync(datei, 0o600);
}

const ZAEHLEN = `select c.relname::text as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> 'schema_migrations' order by 1`;

async function zeilen(sql) {
  const tabellen = (await sql.query(ZAEHLEN)).map((r) => r.t);
  const out = {};
  for (const t of tabellen) {
    out[t] = Number((await sql.query(`select count(*) as n from public."${t}"`))[0].n);
  }
  return out;
}

async function main() {
  const { stufe } = parseArgs(process.argv.slice(2));
  const datei = neonEnvFile();
  const rolle = readSetting('SICHERUNG_ROLLE', process.env, datei);
  if (!rolle) throw new Error(`SICHERUNG_ROLLE fehlt in ${datei}`);
  const url = urlFor(stufe, process.env, datei);
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  console.log(`Stufe ${stufe}: ${describeTarget(url)}`);
  const [{ eigentuemer }] = await sql.query(
    `select pg_get_userbyid(c.relowner) as eigentuemer from pg_class c
     join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'children'`,
  );
  const kennwort = passwort();
  for (const text of anweisungen(rolle, kennwort, eigentuemer)) await sql.query(text);
  const neu = rollenUrl(url, rolle, kennwort);
  setzeWert(datei, SCHLUESSEL[stufe], neu);
  console.log(`Rolle eingerichtet, Adresse in ${datei} unter ${SCHLUESSEL[stufe]}`);

  // Zeilenzahlen als Eigentümer und als Sicherungsrolle (Neon braucht für ein neues Passwort einen
  // Moment – bei einem Anmeldefehler kurz warten und erneut aufrufen)
  const soll = await zeilen(sql);
  const ist = await zeilen(neon(neu));
  for (const [t, n] of Object.entries(soll))
    console.log(`${t}: Eigentümer ${n}, Sicherung ${ist[t]}`);
  if (JSON.stringify(soll) !== JSON.stringify(ist))
    throw new Error('Sicherungsrolle sieht nicht alle Zeilen');
  console.log('gleich – die Sicherung sieht alle Zeilen');
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    console.error(`Abgebrochen: ${err instanceof Error ? err.message : String(err)}`); // nie die Adresse
    process.exit(1);
  });
}
