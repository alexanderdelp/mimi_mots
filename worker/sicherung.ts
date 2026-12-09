/**
 * Tägliche Sicherung der Datenbank nach R2 – Vorlage aus dem Skill `neon`. Nach `worker/sicherung.ts`,
 * dazu `sicherung.test.ts` und `scripts/wiederherstellen.mjs`. Aufruf aus dem Cron des Workers:
 *
 *   // wrangler.jsonc (oberste Ebene, nicht in `previews` – Vorschauen sichern nichts):
 *   //   "triggers": { "crons": ["17 3 * * *"] },
 *   //   "r2_buckets": [{ "binding": "SICHERUNG", "bucket_name": "<projekt>-sicherung" }]
 *   async scheduled(event, env, ctx) {
 *     if (event.cron === '17 3 * * *' && env.SICHERUNG && env.DATABASE_URL) {
 *       ctx.waitUntil(sichereDatenbank(neonDb(env.DATABASE_URL), env.SICHERUNG).catch((e) => console.error('sicherung', e)));
 *     }
 *   }
 *
 * Ablage: `neon/JJJJ-MM-TT.json.gz` (ein Stand je Tag, UTC) und `neon/letzte.json` (Datum, Größe, Zeilen je
 * Tabelle – zum Prüfen, ob die Sicherung läuft). Ältere Stände als `tage` (Vorgabe 30) werden gelöscht, aber
 * nur nach einer erfolgreichen neuen Sicherung.
 *
 * Inhalt: alle Tabellen eines Schemas (Vorgabe `public`) außer `schema_migrations` und `_testdatenbank`, in
 * einer Anweisung gelesen (ein Stand über alle Tabellen), in der Reihenfolge der Fremdschlüssel. Die Zeilen
 * stehen je Tabelle als JSON-Text (`zeilen`), so wie Postgres sie ausgibt – Zahlen bleiben genau. Berechnete
 * Spalten fehlen (entstehen beim Einspielen neu). Höchstens 100 Tabellen; für große Datenbanken (mehr als
 * einige 10 MB) taugt die Vorlage nicht.
 *
 * Wiederherstellen: `node scripts/wiederherstellen.mjs <datei>` in einen neuen, leeren Neon-Branch (SKILL.md).
 */

/** Passt zu `Db` aus worker/db.ts und zu `pgliteDb()`. */
export interface SicherungsDb {
  query(text: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
}

/** Der Teil von R2Bucket, den die Sicherung braucht. */
export interface Ablage {
  put(key: string, value: ArrayBuffer | string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string | string[]): Promise<void>;
}

export type Tabelle = { name: string; spalten: string[] };
export type Bericht = { datei: string; erstellt: string; bytes: number; tabellen: { name: string; zeilen: number }[]; geloescht: string[] };

export const FORMAT = 'neon-sicherung/1';
export const PREFIX = 'neon/';
const OHNE = ['schema_migrations', '_testdatenbank'];
const DATEI = /^neon\/(\d{4}-\d{2}-\d{2})\.json\.gz$/;

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
const alsJson = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));

/** Tabellen mit Spalten (ohne berechnete), sortiert: referenzierte Tabellen vor den verweisenden. */
export async function tabellenFolge(db: SicherungsDb, schema = 'public', ohne: string[] = OHNE): Promise<Tabelle[]> {
  const rows = await db.query(
    `select c.relname::text as name,
       (select coalesce(json_agg(a.attname::text order by a.attnum), '[]'::json) from pg_attribute a
         where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '') as spalten,
       (select coalesce(json_agg(distinct r.relname::text), '[]'::json) from pg_constraint k
         join pg_class r on r.oid = k.confrelid
         where k.conrelid = c.oid and k.contype = 'f' and r.oid <> c.oid and r.relnamespace = c.relnamespace) as abhaengig
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relkind in ('r', 'p') and not c.relispartition
     order by c.relname`,
    [schema],
  );
  const alle = rows
    .map((r) => ({ name: String(r.name), spalten: alsJson<string[]>(r.spalten), abhaengig: alsJson<string[]>(r.abhaengig) }))
    .filter((t) => !ohne.includes(t.name));
  // Kahn: zuerst, was von nichts (mehr) abhängt; Zyklen ans Ende (beim Einspielen dann „deferrable“ nötig)
  const offen = new Map(alle.map((t) => [t.name, t]));
  const folge: Tabelle[] = [];
  while (offen.size) {
    const bereit = [...offen.values()].filter((t) => t.abhaengig.every((d) => !offen.has(d)));
    const naechste = bereit.length ? bereit : [...offen.values()];
    for (const t of naechste) {
      folge.push({ name: t.name, spalten: t.spalten });
      offen.delete(t.name);
    }
  }
  return folge;
}

/** Angewendete Migrationen (Skript `migrieren.mjs`: Spalte name, dbmate: Spalte version); leer ohne Protokoll. */
async function migrationen(db: SicherungsDb, schema: string): Promise<string[]> {
  const cols = await db.query(
    `select column_name::text as c from information_schema.columns where table_schema = $1 and table_name = 'schema_migrations'`,
    [schema],
  );
  const spalte = cols.some((r) => r.c === 'name') ? 'name' : cols.some((r) => r.c === 'version') ? 'version' : null;
  if (!spalte) return [];
  const rows = await db.query(`select ${spalte}::text as m from ${ident(schema)}.schema_migrations order by 1`);
  return rows.map((r) => String(r.m));
}

/** Sicherung als JSON-Text, dazu Zeilen je Tabelle. */
export async function sicherungErstellen(
  db: SicherungsDb,
  { schema = 'public', ohne = OHNE, jetzt = new Date() }: { schema?: string; ohne?: string[]; jetzt?: Date } = {},
): Promise<{ text: string; tabellen: { name: string; zeilen: number }[] }> {
  const folge = await tabellenFolge(db, schema, ohne);
  if (folge.length > 100) throw new Error(`${folge.length} Tabellen – die Vorlage sichert höchstens 100`);
  const params: unknown[] = [];
  const teile = folge.map((t) => {
    params.push(t.name, JSON.stringify(t.spalten));
    const n = params.length;
    const quelle = `${ident(schema)}.${ident(t.name)}`;
    const spalten = t.spalten.map(ident).join(', ');
    return {
      daten: `json_build_object('name', $${n - 1}::text, 'spalten', $${n}::json, 'zeilen',
        (select coalesce(json_agg(x), '[]'::json) from (select ${spalten} from ${quelle}) x)::text)`,
      anzahl: `(select count(*) from ${quelle})`,
    };
  });
  // eine Anweisung = ein Stand über alle Tabellen
  const [row] = await db.query(
    `select json_build_array(${teile.map((t) => t.daten).join(', ')})::text as daten,
            json_build_array(${teile.map((t) => t.anzahl).join(', ')}) as anzahl`,
    params,
  );
  const daten = String(row?.daten ?? '[]');
  const anzahl = alsJson<(number | string)[]>(row?.anzahl ?? []);
  const kopf = { format: FORMAT, erstellt: jetzt.toISOString(), schema, migrationen: await migrationen(db, schema) };
  return {
    text: `${JSON.stringify(kopf).slice(0, -1)},"tabellen":${daten}}`,
    tabellen: folge.map((t, i) => ({ name: t.name, zeilen: Number(anzahl[i] ?? 0) })),
  };
}

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

const tag = (d: Date) => d.toISOString().slice(0, 10);

/** Löscht Stände, die älter als `tage` sind (nach dem Datum im Namen). Andere Dateien bleiben. */
export async function alteSicherungenLoeschen(ablage: Ablage, { tage = 30, jetzt = new Date() } = {}): Promise<string[]> {
  const grenze = tag(new Date(jetzt.getTime() - tage * 86_400_000));
  const alt: string[] = [];
  let cursor: string | undefined;
  do {
    const seite = await ablage.list({ prefix: PREFIX, cursor });
    for (const { key } of seite.objects) {
      const datum = DATEI.exec(key)?.[1];
      if (datum && datum < grenze) alt.push(key);
    }
    cursor = seite.truncated ? seite.cursor : undefined;
  } while (cursor);
  for (let i = 0; i < alt.length; i += 1000) await ablage.delete(alt.slice(i, i + 1000));
  return alt;
}

/** Sichern, Stand vermerken, alte Stände löschen. Wirft bei Fehlern (dann wird nichts gelöscht). */
export async function sichereDatenbank(
  db: SicherungsDb,
  ablage: Ablage,
  { tage = 30, jetzt = new Date(), schema = 'public', ohne = OHNE }: { tage?: number; jetzt?: Date; schema?: string; ohne?: string[] } = {},
): Promise<Bericht> {
  const { text, tabellen } = await sicherungErstellen(db, { schema, ohne, jetzt });
  const datei = `${PREFIX}${tag(jetzt)}.json.gz`;
  const inhalt = await gzip(text);
  await ablage.put(datei, inhalt, { httpMetadata: { contentType: 'application/gzip' } });
  const bericht = { datei, erstellt: jetzt.toISOString(), bytes: inhalt.byteLength, tabellen };
  await ablage.put(`${PREFIX}letzte.json`, JSON.stringify(bericht, null, 2), { httpMetadata: { contentType: 'application/json' } });
  const geloescht = await alteSicherungenLoeschen(ablage, { tage, jetzt });
  return { ...bericht, geloescht };
}
