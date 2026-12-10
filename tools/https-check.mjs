// B-125: Live-Prüfung nach dem Ausliefern – nur https, kein workers.dev.
// Aufruf: npm run check:https [-- <host> …]   (ohne Host: Produktion und Integration)
// Prüft je Host: http leitet dauerhaft auf https um (Pfad und Query bleiben), https antwortet mit
// HSTS, /eltern antwortet. Dazu: unter workers.dev ist die App nicht erreichbar.
// B-134: HSTS setzt die Zone bytekaska.de, die App übernimmt deren Zeit – jede max-age über 0 gilt.
const HOSTS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['mimimots.bytekaska.de', 'main.mimimots.bytekaska.de'];
const WORKERS_DEV = 'https://mimimots.alexanderdelp.workers.dev/';

let failed = 0;
const check = (ok, text) => {
  console.log(`${ok ? '✓' : '✗'} ${text}`);
  if (!ok) failed++;
};

for (const host of HOSTS) {
  const http = await fetch(`http://${host}/eltern?x=1`, { redirect: 'manual' });
  check(
    http.status === 301 && http.headers.get('location') === `https://${host}/eltern?x=1`,
    `http://${host} → ${http.status} ${http.headers.get('location') ?? ''}`,
  );
  const https = await fetch(`https://${host}/`);
  check(https.status === 200, `https://${host}/ → ${https.status}`);
  const hsts = https.headers.get('strict-transport-security');
  const maxAge = Number(/max-age=(\d+)/i.exec(hsts ?? '')?.[1] ?? 0);
  check(
    maxAge > 0,
    `HSTS ${hsts ?? 'fehlt'}${maxAge > 0 ? ` (${Math.round(maxAge / 86400)} Tage, aus der Zone)` : ''}`,
  );
  const parent = await fetch(`https://${host}/eltern`);
  check(parent.status === 200, `https://${host}/eltern → ${parent.status}`);
}

try {
  const dev = await fetch(WORKERS_DEV, { redirect: 'manual' });
  const text = await dev.text();
  check(!(dev.ok && text.includes('Mimi')), `workers.dev → ${dev.status} (nicht die App)`);
} catch {
  check(true, 'workers.dev → nicht erreichbar');
}

if (failed) {
  console.log(`${failed} Prüfung(en) fehlgeschlagen`);
  process.exit(1);
}
