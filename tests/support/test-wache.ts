/**
 * Wächter für Integrationstests gegen echtes Neon – Vorlage aus dem Skill `neon`. Nach
 * `tests/support/test-wache.ts`. Verhindert, dass ein Test an Produktion oder Vorschau läuft.
 *
 *   const url = testUrl();                                   // null → Test überspringen
 *   describe.skipIf(!url)('gegen Neon', () => {
 *     beforeAll(() => pruefeTestdatenbank(neon(url!)));      // neon() aus @neondatabase/serverless
 *     …
 *   });
 *
 * Zwei Sicherungen: (1) NEON_TEST_URL ist nicht dieselbe Datenbank (Endpunkt und Name, Benutzer und Pooler
 * egal) wie eine Adresse der Produktion oder Vorschau in der Umgebung; (2) die Datenbank trägt die Tabelle `_testdatenbank`
 * (einmal beim Anlegen: `create table _testdatenbank (seit timestamptz default now())`). Produktion und
 * Vorschau haben sie nie. Tests legen eigene Datensätze mit Zufallsschlüssel an und räumen sie auf.
 */
type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

const ANDERE_STUFEN = ['DATABASE_URL_PRODUCTION', 'DATABASE_URL_PREVIEW', 'DATABASE_URL'];

/** Endpunkt (ohne „-pooler“) und Datenbank: gleich = dieselbe Datenbank. */
function datenbank(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.split('.')[0]!.replace(/-pooler$/, '')}/${u.pathname.replace(/^\//, '') || 'neondb'}`;
  } catch {
    throw new Error('Adresse in NEON_TEST_URL oder einer Stufe ist ungültig – Test abgebrochen');
  }
}

/** NEON_TEST_URL oder null; Abbruch, wenn sie dieselbe Datenbank wie eine andere Stufe ist. */
export function testUrl(env: Record<string, string | undefined> = process.env): string | null {
  const url = env.NEON_TEST_URL?.trim();
  if (!url) return null;
  const ziel = datenbank(url);
  for (const key of ANDERE_STUFEN) {
    const andere = env[key]?.trim();
    if (andere && datenbank(andere) === ziel) {
      throw new Error(`NEON_TEST_URL ist dieselbe Datenbank wie ${key} – Test abgebrochen`);
    }
  }
  return url;
}

/** Bricht ab, wenn die Datenbank nicht als Test-Datenbank markiert ist. */
export async function pruefeTestdatenbank(sql: { query: Query } | Query): Promise<void> {
  const query: Query = typeof sql === 'function' ? sql : (t, p) => sql.query(t, p);
  const rows = await query("select to_regclass('public._testdatenbank') is not null as marke");
  if (rows[0]?.marke !== true) throw new Error('Keine Test-Datenbank (Tabelle _testdatenbank fehlt) – Test abgebrochen');
}
