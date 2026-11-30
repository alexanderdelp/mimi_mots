// B-125: Live-Prüfung nach dem Ausliefern – nur https, kein workers.dev.
// Aufruf: npm run check:https [-- <host> …]   (ohne Host: Produktion und Integration)
// Prüft je Host: http leitet dauerhaft auf https um (Pfad und Query bleiben), https antwortet mit
// HSTS, /eltern antwortet. Dazu: unter workers.dev ist die App nicht erreichbar.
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
  check(
    /max-age=31536000/.test(https.headers.get('strict-transport-security') ?? ''),
    `HSTS ${https.headers.get('strict-transport-security') ?? 'fehlt'}`,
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
