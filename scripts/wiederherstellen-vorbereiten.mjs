#!/usr/bin/env node
// Skill neon, Wiederherstellen für mimi_mots (dbmate): eine neue, leere Datenbank so weit bringen, dass
// `scripts/wiederherstellen.mjs` die Sicherung einspielen kann.
//
//   node scripts/wiederherstellen-vorbereiten.mjs <scratch>/sicherung.json.gz
//   node scripts/wiederherstellen.mjs <scratch>/sicherung.json.gz
//
// Ziel: WIEDERHERSTELLEN_URL (Umgebung oder ~/.config/mimi_mots/neon.env), eine neue Datenbank, z. B.
// `wiederherstellung_20261209` im Branch production; nie dieselbe Datenbank wie Produktion oder Vorschau
// (Prüfung aus der Vorlage, `zielUrl`). Schritte:
// 1. Abbruch, wenn die Datenbank nicht leer ist.
// 2. Was in einer echten Datenbank Neon anlegt, als Attrappe (`NEON_ATTRAPPE`): Schema `auth` mit
//    `auth.user_id()`/`auth.session()` (Data API) und `neon_auth."user"` (Neon Auth). Die Migrationen
//    brauchen sie; benutzt werden sie in der Wiederherstellung nicht (`owner` kommt aus der Sicherung).
// 3. `dbmate up` mit genau den Migrationen der Sicherung (spätere bleiben weg – sonst passt das
//    Protokoll nicht).
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeTarget } from './migrieren.mjs';
import { leseSicherung, zielUrl } from './wiederherstellen.mjs';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

/** Teile von Neon (Data API, Neon Auth), die die Migrationen voraussetzen – ohne `or replace` und
 *  ohne `if not exists`: Gibt es sie schon, ist es keine neue Datenbank, und es bricht ab. */
export const NEON_ATTRAPPE = [
  'create schema auth',
  `create function auth.user_id() returns text language sql stable as $$ select null::text $$`,
  `create function auth.session() returns jsonb language sql stable as $$ select '{}'::jsonb $$`,
  'create schema neon_auth',
  `create table neon_auth."user" (id uuid primary key, email text not null,
     "emailVerified" boolean not null default false, banned boolean)`,
];

/** Migrationsdateien (dbmate) zu den Versionen der Sicherung; fehlt eine, Abbruch. */
export function dateienFuer(versionen, dateien = readdirSync(MIGRATIONS)) {
  const fehlen = [];
  const gefunden = versionen.map((v) => {
    const datei = dateien.find((f) => f.startsWith(`${v}_`) && f.endsWith('.sql'));
    if (!datei) fehlen.push(v);
    return datei;
  });
  if (fehlen.length)
    throw new Error(`Migrationen der Sicherung fehlen im Repo: ${fehlen.join(', ')}`);
  return gefunden;
}

async function main() {
  const datei = process.argv[2];
  if (!datei)
    throw new Error('Aufruf: node scripts/wiederherstellen-vorbereiten.mjs <sicherung.json.gz>');
  const sicherung = leseSicherung(datei);
  const url = zielUrl();
  console.log(`Ziel: ${describeTarget(url)}`);
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  const [leer] = await sql.query(
    `select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind in ('r', 'p'))::int as tabellen,
            (select count(*) from pg_namespace where nspname in ('auth', 'neon_auth'))::int as schemas`,
  );
  if (leer.tabellen || leer.schemas)
    throw new Error('Ziel ist nicht leer – neue Datenbank anlegen');
  for (const text of NEON_ATTRAPPE) await sql.query(text);
  console.log('Attrappe für Data API und Neon Auth angelegt');

  const dateien = dateienFuer(sicherung.migrationen ?? []);
  const dir = mkdtempSync(join(tmpdir(), 'migrationen-'));
  try {
    for (const f of dateien) copyFileSync(join(MIGRATIONS, f), join(dir, f));
    const run = spawnSync(
      'npx',
      ['dbmate', '--migrations-dir', dir, '--no-dump-schema', '--wait', 'up'],
      {
        env: { ...process.env, DATABASE_URL: url },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      },
    );
    const hide = (text) => text.replace(/postgres(ql)?:\/\/\S+/g, '<adresse>'); // nie die Adresse
    process.stdout.write(hide(run.stdout ?? ''));
    process.stderr.write(hide(run.stderr ?? ''));
    if (run.status !== 0) throw new Error(`dbmate up fehlgeschlagen (${run.status})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    `bereit: ${dateien.length} Migrationen – weiter mit node scripts/wiederherstellen.mjs ${datei}`,
  );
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
