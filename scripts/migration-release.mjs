#!/usr/bin/env node
// B-133 (Nutzerentscheidung 2026-12-11, Vorschlag A): Migrationen kommen erst mit dem Release in die
// Produktion, nach einem Snapshot – nicht mehr beim Push auf main (db.yml migriert nur vorschau/test).
//
//   npm run db:release -- --version 1.9.0               # nur lesen: was steht in Produktion aus?
//   npm run db:release -- --version 1.9.0 --gesichert   # mit Release-Freigabe: Snapshot, dann dbmate up
//
// Steht nichts aus, gibt es keinen Snapshot und keine Migration. Mit --gesichert: Snapshot
// `vor-<version>` des Branches `production` (Neon-API; geht nur bei Root-Branches), warten, bis er
// fertig ist, dann `dbmate up` gegen Produktion. Aus ~/.config/mimi_mots/neon.env (nie ausgegeben):
// DATABASE_URL_PRODUCTION, NEON_API_KEY (projektbezogen), NEON_PROJECT_ID. Den Snapshot nach einigen
// Tagen in der Konsole löschen (docs/betrieb.md).
import { spawnSync } from 'node:child_process';
import { readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeTarget, readSetting } from './migrieren.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
const API = 'https://console.neon.tech/api/v2';
const FERTIG = new Set(['finished', 'skipped']);
const FEHLER = new Set(['failed', 'error', 'cancelled']);

/** Argumente: --version x.y.z ist Pflicht, --gesichert = die Release-Freigabe liegt vor. */
export function parseArgs(args) {
  const i = args.indexOf('--version');
  const version = i >= 0 ? args[i + 1] : undefined;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('--version x.y.z fehlt (Version des Releases, für den Namen des Snapshots)');
  }
  return { version, gesichert: args.includes('--gesichert') };
}

export const snapshotName = (version) => `vor-${version}`;

/** Versionen der Dateien in db/migrations (Zeitstempel vor dem ersten „_“), sortiert. */
export function dateiVersionen(namen) {
  return namen
    .filter((n) => /^\d+_.+\.sql$/.test(n))
    .map((n) => n.slice(0, n.indexOf('_')))
    .sort();
}

/** Was in der Datenbank fehlt (dbmate: schema_migrations.version). */
export function ausstehend(dateien, angewendet) {
  const da = new Set(angewendet.map(String));
  return dateien.filter((v) => !da.has(v));
}

/** Liest die angewendeten Versionen über den HTTP-Zugang von Neon – nur lesend. */
async function angewendeteVersionen(url, fetchImpl) {
  const response = await fetchImpl(`https://${new URL(url).hostname}/sql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'neon-connection-string': url },
    body: JSON.stringify({
      query: 'select version::text as v from schema_migrations order by 1',
      params: [],
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? `HTTP ${response.status}`);
  return body.rows.map((r) => r.v);
}

async function neonApi(fetchImpl, apiKey, method, path) {
  const response = await fetchImpl(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      `Neon-API ${method} ${path.split('?')[0]}: HTTP ${response.status} ${body.message ?? ''}`.trim(),
    );
  return body;
}

/** Snapshot `vor-<version>` des Branches production anlegen und warten, bis er fertig ist. */
export async function snapshot({
  projectId,
  apiKey,
  version,
  fetchImpl = fetch,
  warten = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
}) {
  const { branches } = await neonApi(fetchImpl, apiKey, 'GET', `/projects/${projectId}/branches`);
  const production = branches.find((b) => b.name === 'production');
  if (!production) throw new Error('Kein Branch production im Neon-Projekt');
  const name = snapshotName(version);
  const body = await neonApi(
    fetchImpl,
    apiKey,
    'POST',
    `/projects/${projectId}/branches/${production.id}/snapshot?name=${encodeURIComponent(name)}`,
  );
  for (const op of body.operations ?? []) {
    for (let i = 0; ; i++) {
      const { operation } = await neonApi(
        fetchImpl,
        apiKey,
        'GET',
        `/projects/${projectId}/operations/${op.id}`,
      );
      if (FERTIG.has(operation.status)) break;
      if (FEHLER.has(operation.status))
        throw new Error(`Snapshot ${name}: Vorgang ${operation.status}`);
      if (i >= 120) throw new Error(`Snapshot ${name}: nach 4 min nicht fertig`);
      await warten(2000);
    }
  }
  log(`Snapshot ${name} angelegt (${body.snapshot?.id ?? 'ohne id'})`);
  return name;
}

/** Adresse aus Fehlermeldungen und Ausgaben entfernen. */
const ohneAdresse = (text) => String(text).replace(/postgres(ql)?:\/\/\S+/g, '<adresse>');

function dbmateUp(url) {
  const r = spawnSync(
    'npx',
    ['dbmate', '--migrations-dir', DIR, '--no-dump-schema', '--wait', 'up'],
    {
      env: { ...process.env, DATABASE_URL: url },
      encoding: 'utf8',
    },
  );
  process.stdout.write(ohneAdresse(r.stdout ?? ''));
  process.stderr.write(ohneAdresse(r.stderr ?? ''));
  if (r.status !== 0) throw new Error(`dbmate up fehlgeschlagen (Exit ${r.status})`);
}

/**
 * Ablauf für den Release. Abhängigkeiten sind einsetzbar (Tests): `lesen` liefert die angewendeten
 * Versionen, `sichern` legt den Snapshot an, `migrieren` spielt ein.
 */
export async function release({
  version,
  gesichert,
  dateien,
  lesen,
  sichern,
  migrieren,
  log = console.log,
}) {
  const offen = ausstehend(dateien, await lesen());
  if (offen.length === 0) {
    log('Produktion: keine Migration ausstehend – kein Snapshot, nichts zu tun.');
    return { offen, snapshot: null, migriert: false };
  }
  log(`Produktion: ausstehend ${offen.join(', ')}`);
  if (!gesichert) {
    log('Nur angezeigt. Mit der Release-Freigabe: --gesichert (erst Snapshot, dann Migration).');
    return { offen, snapshot: null, migriert: false };
  }
  const name = await sichern(version);
  await migrieren();
  const rest = ausstehend(dateien, await lesen());
  if (rest.length) throw new Error(`nach der Migration noch ausstehend: ${rest.join(', ')}`);
  log(`Produktion migriert (${offen.length}), Snapshot ${name}.`);
  return { offen, snapshot: name, migriert: true };
}

async function main() {
  const { version, gesichert } = parseArgs(process.argv.slice(2));
  const url = readSetting('DATABASE_URL_PRODUCTION');
  if (!url) throw new Error('DATABASE_URL_PRODUCTION fehlt (~/.config/mimi_mots/neon.env)');
  console.log(`Stufe produktion: ${describeTarget(url)}${gesichert ? '' : ' (nur anzeigen)'}`);
  await release({
    version,
    gesichert,
    dateien: dateiVersionen(readdirSync(DIR)),
    lesen: () => angewendeteVersionen(url, fetch),
    sichern: (v) => {
      const apiKey = readSetting('NEON_API_KEY');
      const projectId = readSetting('NEON_PROJECT_ID');
      if (!apiKey || !projectId)
        throw new Error('NEON_API_KEY oder NEON_PROJECT_ID fehlt (neon.env)');
      return snapshot({ projectId, apiKey, version: v });
    },
    migrieren: async () => dbmateUp(url),
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`Abgebrochen: ${ohneAdresse(err.message ?? err)}`);
    process.exit(1);
  });
}
