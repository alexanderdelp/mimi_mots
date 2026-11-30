#!/usr/bin/env node
// B-122: Mail-Adressen für den Abgleich freigeben bzw. sperren (Tabelle allowed_emails).
// Die Adressen sind privat und stehen nie im Repo. Zugang: DATABASE_URL aus
// ~/.config/mimi_mots/neon.env (wird hier gelesen, nie ausgegeben). Läuft über den HTTP-Zugang
// von Neon (POST https://<host>/sql) – ohne psql und ohne weiteres Paket.
//
//   npm run db:allow -- add eltern@example.org
//   npm run db:allow -- remove eltern@example.org
//   npm run db:allow -- list
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const file = join(homedir(), '.config', 'mimi_mots', 'neon.env');
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*(?:export\s+)?DATABASE_URL\s*=\s*['"]?([^'"\s]+)/.exec(line);
    if (match) return match[1];
  }
  throw new Error(`DATABASE_URL fehlt (${file})`);
}

async function sql(query, params = []) {
  const url = databaseUrl();
  const response = await fetch(`https://${new URL(url).hostname}/sql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'neon-connection-string': url },
    body: JSON.stringify({ query, params }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? `HTTP ${response.status}`);
  return body.rows;
}

const [command, email] = process.argv.slice(2);
const clean = email?.trim().toLowerCase();
try {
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
    console.log('npm run db:allow -- add|remove <mail> | list');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Fehler: ${error.message}`);
  process.exitCode = 1;
}
