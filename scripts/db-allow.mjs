#!/usr/bin/env node
// B-122: Mail-Adressen für den Abgleich freigeben bzw. sperren (Tabelle allowed_emails).
// Die Adressen sind privat und stehen nie im Repo. Die Stufe ist Pflicht (Skill neon: kein stilles
// Ziel): Adresse aus der Umgebung oder ~/.config/mimi_mots/neon.env (wird gelesen, nie ausgegeben) –
// produktion → DATABASE_URL_PRODUCTION (sonst DATABASE_URL), vorschau → DATABASE_URL_PREVIEW.
// Läuft über den HTTP-Zugang von Neon (POST https://<host>/sql) – ohne psql und ohne weiteres Paket.
//
//   npm run db:allow -- --stufe vorschau add test@example.org
//   npm run db:allow -- --stufe produktion add eltern@example.org
//   npm run db:allow -- --stufe produktion remove eltern@example.org
//   npm run db:allow -- --stufe vorschau list
import { describeTarget, readSetting } from './migrieren.mjs';

const KEYS = {
  produktion: ['DATABASE_URL_PRODUCTION', 'DATABASE_URL'],
  vorschau: ['DATABASE_URL_PREVIEW'],
  test: ['NEON_TEST_URL'],
};

function databaseUrl(stufe) {
  const keys = KEYS[stufe];
  if (!keys) throw new Error('--stufe muss produktion, vorschau oder test sein');
  for (const key of keys) {
    const url = readSetting(key);
    if (url) return url;
  }
  throw new Error(`${keys[0]} fehlt (Umgebung oder ~/.config/mimi_mots/neon.env)`);
}

let url;

async function sql(query, params = []) {
  const response = await fetch(`https://${new URL(url).hostname}/sql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'neon-connection-string': url },
    body: JSON.stringify({ query, params }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? `HTTP ${response.status}`);
  return body.rows;
}

const args = process.argv.slice(2);
const at = args.indexOf('--stufe');
const stufe = at >= 0 ? args.splice(at, 2)[1] : undefined;
const [command, email] = args;
const clean = email?.trim().toLowerCase();
try {
  url = databaseUrl(stufe);
  console.log(`Stufe ${stufe}: ${describeTarget(url)}`);
  if (command === 'add' && clean) {
    await sql('insert into allowed_emails (email) values ($1) on conflict do nothing', [clean]);
    console.log('freigegeben');
  } else if (command === 'remove' && clean) {
    await sql('delete from allowed_emails where email = $1', [clean]);
    console.log('gesperrt');
  } else if (command === 'list') {
    const rows = await sql('select email from allowed_emails order by email');
    console.log(`${rows.length} freigegeben`);
    for (const row of rows) console.log(row.email);
  } else {
    console.log('npm run db:allow -- --stufe produktion|vorschau add|remove <mail> | list');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Fehler: ${error.message}`);
  process.exitCode = 1;
}
