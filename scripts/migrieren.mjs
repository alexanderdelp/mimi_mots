#!/usr/bin/env node
/**
 * Migrationen für Neon – Vorlage aus dem Skill `neon` (Repo grundlagen; nach kalender
 * `scripts/migrate.mjs` und pietklautdat `tools/neon-migrieren.mjs`). Nach `scripts/migrieren.mjs`,
 * dazu `migrieren.d.mts` (Typen für Tests) und `migrieren.test.ts`.
 *
 *   node scripts/migrieren.mjs --stufe vorschau                  # vor dem Merge
 *   node scripts/migrieren.mjs --stufe produktion --dry-run      # Stand für den Release-PR
 *   node scripts/migrieren.mjs --stufe produktion --gesichert    # mit Release-Freigabe, nach dem Snapshot
 *   node scripts/migrieren.mjs --stufe test                      # Test-Datenbank
 *
 * Die Stufe ist Pflicht – es gibt kein stilles Ziel. Adresse je Stufe aus der Umgebung oder aus
 * ~/.config/<projekt>/neon.env (<projekt> = Name des Repo-Ordners): produktion → DATABASE_URL_PRODUCTION,
 * vorschau → DATABASE_URL_PREVIEW, test → NEON_TEST_URL. Nie als Argument (Shell-Historie). Ausgegeben wird
 * nur Endpunkt und Datenbank, nie Benutzer oder Passwort.
 *
 * Dateien: migrations/NNN_name.sql. Anweisungen enden mit „;“ am Zeilenende; keine $$-Funktionskörper und
 * kein „--“ in Zeichenketten (dafür dbmate). Jede Datei läuft in einer Transaktion. Angewendete Dateien nie
 * ändern: Die Prüfsumme in schema_migrations meldet es. Bestehende Tabellen schema_migrations(name, applied_at)
 * aus kalender/pietklautdat werden um die Spalte checksum ergänzt.
 * Braucht @neondatabase/serverless (nur für den Aufruf, nicht für die Tests).
 *
 * Abweichungen in mimi_mots (Stand grundlagen 09aa901): Dateien in db/migrations/. Die Neon-Datenbanken
 * führen das Protokoll von dbmate (schema_migrations.version, `npm run db:migrate`, Workflow db.yml); dort
 * bricht migrate() ab, bevor es etwas anlegt oder ergänzt (abbrechenBeiDbmate). Gebraucht wird das Skript
 * für Datenbanken ohne Protokoll (wiederherstellen.mjs, PGlite in den Tests) und als Bibliothek.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STUFEN = { produktion: 'DATABASE_URL_PRODUCTION', vorschau: 'DATABASE_URL_PREVIEW', test: 'NEON_TEST_URL' };
const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

/** Anweisungen einer Datei: ohne Zeilenkommentare, getrennt an „;“ am Zeilenende. */
export function statements(text, name = 'Migration') {
  if (text.includes('$$')) throw new Error(`${name}: $$-Körper werden nicht unterstützt (dbmate verwenden)`);
  return text
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function checksum(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** Migrationsdateien sortiert; doppelte Nummern sind ein Fehler (parallele Branches). */
export function loadMigrations(dir = DIR) {
  const names = readdirSync(dir)
    .filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f))
    .sort();
  const seen = new Map();
  for (const n of names) {
    const nr = n.slice(0, 3);
    if (seen.has(nr)) throw new Error(`Nummer ${nr} doppelt: ${seen.get(nr)} und ${n}`);
    seen.set(nr, n);
  }
  return names.map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
}

/** Was steht aus, was wurde nach dem Einspielen geändert? `applied`: Name → Prüfsumme (null bei alten Einträgen). */
export function plan(applied, files) {
  const pending = files.filter((f) => !applied.has(f.name));
  const changed = files.filter((f) => applied.get(f.name) && applied.get(f.name) !== checksum(f.text));
  return { pending, changed };
}

/** Protokoll lesen, ohne etwas anzulegen (für --dry-run gegen Produktion): fehlt Tabelle oder Spalte, leer bzw. null. */
async function readApplied(db) {
  const [t] = await db.query("select to_regclass('schema_migrations') is not null as da");
  if (!t?.da) return [];
  const [c] = await db.query(
    "select exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'schema_migrations' and column_name = 'checksum') as da",
  );
  return db.query(`select name, ${c?.da ? 'checksum' : 'null::text as checksum'} from schema_migrations order by name`);
}

/** mimi_mots: Protokoll von dbmate (Spalte version, keine Spalte name) – abbrechen, bevor etwas geschrieben wird. */
async function abbrechenBeiDbmate(db) {
  const rows = await db.query(
    "select column_name::text as c from information_schema.columns where table_schema = current_schema() and table_name = 'schema_migrations'",
  );
  const cols = rows.map((r) => String(r.c));
  if (cols.includes('version') && !cols.includes('name')) {
    throw new Error(
      'schema_migrations stammt von dbmate (Spalte version) – hier npm run db:migrate bzw. npm run db:status nutzen',
    );
  }
}

/**
 * Wendet ausstehende Migrationen an, jede in einer Transaktion. Mit dryRun wird nur gelesen, auch die
 * Protokolltabelle wird dann nicht angelegt oder ergänzt.
 * `db`: { query(text, params) → Zeilen, transaction([{ text, params }]) } – Neon: siehe main(), Tests: pgliteDb().
 */
export async function migrate(db, files, { dryRun = false, log = console.log } = {}) {
  await abbrechenBeiDbmate(db);
  if (!dryRun) {
    await db.query(
      'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())',
    );
    await db.query('alter table schema_migrations add column if not exists checksum text');
  }
  const rows = await readApplied(db);
  const applied = new Map(rows.map((r) => [String(r.name), r.checksum == null ? null : String(r.checksum)]));
  const { pending, changed } = plan(applied, files);
  if (changed.length) {
    throw new Error(`nach dem Einspielen geändert: ${changed.map((f) => f.name).join(', ')} – neue Migration statt Änderung`);
  }
  const last = rows.at(-1)?.name;
  log(`Stand: ${rows.length} angewendet${last ? `, zuletzt ${last}` : ''}; ${pending.length} ausstehend`);
  for (const f of pending) {
    const parts = statements(f.text, f.name);
    if (dryRun) {
      log(`ausstehend: ${f.name} (${parts.length} Anweisungen)`);
      continue;
    }
    await db.transaction([
      ...parts.map((text) => ({ text, params: [] })),
      { text: 'insert into schema_migrations (name, checksum) values ($1, $2)', params: [f.name, checksum(f.text)] },
    ]);
    log(`angewendet: ${f.name}`);
  }
  return { pending: pending.map((f) => f.name), applied: dryRun ? [] : pending.map((f) => f.name) };
}

/** Endpunkt und Datenbank, ohne Benutzer und Passwort. */
export function describeTarget(url) {
  const u = new URL(url);
  return `${u.hostname.split('.')[0]}/${u.pathname.replace(/^\//, '')}`;
}

/** Neon-Endpunkt einer Adresse (ohne „-pooler“): gleicher Endpunkt = gleicher Branch. */
export function endpointOf(url) {
  return new URL(url).hostname.split('.')[0].replace(/-pooler$/, '');
}

/** Endpunkt und Datenbank: gleich = dieselbe Datenbank (Benutzer, Passwort und Pooler egal). */
export function sameDatabase(a, b) {
  const db = (url) => new URL(url).pathname.replace(/^\//, '') || 'neondb';
  return endpointOf(a) === endpointOf(b) && db(a) === db(b);
}

function projectName() {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return basename(dirname(common));
  } catch {
    return basename(process.cwd());
  }
}

/** ~/.config/<projekt>/neon.env – erst beim Aufruf bestimmt (kein git beim Import). */
export function neonEnvFile() {
  return join(homedir(), '.config', projectName(), 'neon.env');
}

/** Wert aus der Umgebung oder aus neon.env (Werte mit „&“ dort in Anführungszeichen). */
export function readSetting(key, env = process.env, file = neonEnvFile()) {
  if (env[key]) return env[key];
  if (existsSync(file)) {
    const line = readFileSync(file, 'utf8')
      .split('\n')
      .map((l) => l.trim().replace(/^export\s+/, ''))
      .find((l) => l.startsWith(`${key}=`));
    if (line) return line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return undefined;
}

/** Adresse der Stufe aus der Umgebung oder aus ~/.config/<projekt>/neon.env. */
export function urlFor(stufe, env = process.env, file = neonEnvFile()) {
  const key = STUFEN[stufe];
  if (!key) throw new Error('--stufe muss produktion, vorschau oder test sein');
  const url = readSetting(key, env, file);
  if (!url) throw new Error(`${key} fehlt (Umgebung oder ${file})`);
  return url;
}

/** Argumente prüfen; Produktion nur nach Snapshot bzw. Sicherungs-Branch. */
export function parseArgs(args) {
  const i = args.indexOf('--stufe');
  const stufe = i >= 0 ? args[i + 1] : undefined;
  const dryRun = args.includes('--dry-run');
  if (stufe === 'produktion' && !dryRun && !args.includes('--gesichert')) {
    throw new Error(
      'Produktion nur mit Release-Freigabe und nach einem Snapshot bzw. Sicherungs-Branch (Neon-Konsole: ' +
        'Branch production → Snapshot oder Branch „vor-NNN“). Danach mit --gesichert aufrufen.',
    );
  }
  return { stufe, dryRun };
}

async function main() {
  const { stufe, dryRun } = parseArgs(process.argv.slice(2));
  const url = urlFor(stufe);
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  const db = {
    query: (text, params = []) => sql.query(text, params),
    transaction: (items) => sql.transaction((tx) => items.map((s) => tx.query(s.text, s.params ?? []))),
  };
  console.log(`Stufe ${stufe}: ${describeTarget(url)}${dryRun ? ' (nur anzeigen)' : ''}`);
  await migrate(db, loadMigrations(), { dryRun });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`Migration abgebrochen: ${err instanceof Error ? err.message : String(err)}`); // nie die Adresse
    process.exit(1);
  });
}
