# Betrieb: Datenbank je Stufe, Sicherung, Wiederherstellung

Nach den Skills `neon` und `cloudflare` (Stand 09.12.2026). Zugangsdaten stehen nie im Repo; Werte
nie ausgeben, nie als Argument (Shell-Historie).

## Stufen

> **Stand 09.12.2026 (B-133, Entwurf):** Sicherung und Wiederherstellen sind fertig. Die Vorschau hängt
> noch an Produktion – das eigene Neon-Projekt `mimi_mots_vorschau` wartet auf Alex' Entscheidung. Die
> Tabelle zeigt das Ziel.

| Git-Branch | Stufe | Neon | Adressen im Worker (`wrangler.jsonc`) | Secrets im Worker |
| --- | --- | --- | --- | --- |
| `release` | Produktion | Projekt `mimi_mots`, Branch `production` | `vars` | `SICHERUNG_DATABASE_URL` |
| `main`, andere | Integration, Abnahme | Projekt `mimi_mots_vorschau`, Branch `vorschau` | `previews.vars` | keine |
| lokal | Dev-Server, `wrangler dev` | Projekt `mimi_mots_vorschau`, Branch `vorschau` | `tools/neon.ts` (Vite-Proxy), `.dev.vars` | `.dev.vars` |

- **Vorschau und lokal nie an Produktion:** Vorschauen sind öffentlich und laufen mit ungeprüftem Code.
  Ein Unit-Test (`tests/worker.test.ts`) prüft, dass `previews.vars` und der lokale Proxy auf einen
  anderen Neon-Endpunkt zeigen als `vars`.
- **Eigenes Neon-Projekt für Vorschau und Test** (Abweichung vom Skill, der Branches eines Projekts
  vorsieht): Neon legt im Projekt `mimi_mots` keine Branches ohne Daten an („project with a legacy web
  access role do not support schema-only branches“ – die Rolle `anonymous` der Data API); ein normaler
  Branch kopierte alle echten Daten samt Anmeldesitzungen. Nebenwirkung: Vorschau-Zugangsdaten öffnen
  Produktion nie, und die Vorschau verbraucht keine Rechenzeit der Produktion.
- **Neon Auth und Data API** hat jeder Branch für sich (eigene Adressen, eigene Konten). Auf der
  Vorschau: Mails über Resend wie in Produktion, Trusted Domain `https://main.mimimots.bytekaska.de`
  (der Worker meldet jede Vorschau mit dieser Adresse an, `NEON_AUTH_ORIGIN`), `localhost` erlaubt.
- **Testkonten der Vorschau** stehen nur in deren `allowed_emails` (`npm run db:allow -- --stufe
  vorschau add <mail>`). Echte Adressen der Familie gehören nur in Produktion.

## Zugänge (`~/.config/mimi_mots/neon.env`, Modus 600)

| Schlüssel | Inhalt |
| --- | --- |
| `DATABASE_URL_PRODUCTION` | Produktion, Eigentümer der Tabellen (Migrationen von Hand nur mit Freigabe) |
| `DATABASE_URL_PREVIEW` | Vorschau, Eigentümer |
| `DATABASE_URL` | alter Name für Produktion (`npm run db:allow` ohne `--stufe`); auslaufend |
| `SICHERUNG_ROLLE` | Name der Rolle für die Sicherung (steht bewusst nicht im öffentlichen Repo) |
| `SICHERUNG_URL_PRODUKTION`, `SICHERUNG_URL_VORSCHAU` | Adresse der Sicherungsrolle je Stufe (`scripts/sicherung-rolle.mjs`) |
| `WIEDERHERSTELLEN_URL` | nur während einer Wiederherstellung: leerer Ziel-Branch |
| `NEON_API_KEY` | Neon-API, nur Projekt `mimi_mots` (Snapshot vor Migrationen der Produktion) |
| `NEON_VORSCHAU_API_KEY` | Neon-API, nur Projekt `mimi_mots_vorschau` (Branches für Tests) |
| `RESEND_API_KEY` | SMTP-Passwort für Neon Auth (Resend) |

Alle Neon-Schlüssel sind projektbezogen (seit 10.12.2026), keiner gilt für alle Projekte. Ein neues
Projekt legt deshalb nur Alex an.

GitHub (`alexanderdelp/mimi_mots`): Variablen `NEON_PROJECT_ID`, `NEON_VORSCHAU_PROJECT_ID`; Secrets
`NEON_DATABASE_URL` (Produktion), `NEON_VORSCHAU_DATABASE_URL`, `NEON_VORSCHAU_API_KEY` (PR-Branches in
der Vorschau). Das Secret `NEON_API_KEY` braucht `db.yml` nach B-133 nicht mehr.

## Migrationen (dbmate, `db/migrations/`)

- PR mit Änderungen unter `db/`: `db.yml` legt `pr-<Nr>` als Kopie von `vorschau` an (Testdaten) und
  spielt die Migrationen dort ein; nach dem Schließen weg.
- Push auf `main`: Migrationen in `vorschau`, dann (bisher) in `production`. Vorschlag „Produktion erst
  mit dem Release, nach einem Sicherungs-Branch“ steht im PR zur Entscheidung.
- Von Hand nur mit Stufe: `DATABASE_URL=… npm run db:migrate` mit der Adresse aus `neon.env`.

## Tägliche Sicherung nach R2

- **Was:** alle Tabellen im Schema `public` außer `schema_migrations` (`allowed_emails`, `children`,
  `word_progress`), ein Stand je Tag als `neon/JJJJ-MM-TT.json.gz`, dazu `neon/letzte.json` (Datum,
  Größe, Zeilen je Tabelle). 30 Tage, ältere Stände löscht der Lauf (erst nach einer erfolgreichen
  Sicherung). Vorlage `worker/sicherung.ts` aus dem Skill `neon`.
- **Wann:** Cron `17 3 * * *` (UTC, 4:17 Uhr MEZ) im Worker der Produktion (`SICHERUNG_CRON` in
  `worker/index.ts`). Vorschauen sichern nie: Bindung und Cron stehen in `wrangler.jsonc` oben, nicht in
  `previews`. Fehlt Bucket oder Secret, passiert nichts außer einer Warnung im Log.
- **Wohin:** R2-Bucket `mimimots-sicherung`, Jurisdiction EU, ohne öffentlichen Zugriff.
- **Wer liest:** eine eigene Rolle (Name in `neon.env`), nur `select`, mit `BYPASSRLS` – sonst sähe sie
  wegen RLS keine Zeile und die Sicherung wäre still leer. Einrichten bzw. Passwort erneuern:
  `node scripts/sicherung-rolle.mjs --stufe vorschau` (Produktion: `--stufe produktion --gesichert`,
  nur mit Freigabe). Das Skript vergleicht die Zeilen je Tabelle als Eigentümer und als Rolle und
  schreibt die Adresse nach `neon.env`. Dann das Secret setzen (Wert über stdin):
  `npx wrangler secret put SICHERUNG_DATABASE_URL`.
- **Nicht gesichert: Schema `neon_auth`** (Konten, Sitzungen, Codes, Schlüssel von Neon Auth). Es enthält
  Geheimnisse (Sitzungs-Token, JWKS-Schlüssel), die in einer Sicherung nichts verloren haben, und Neon
  Auth legt es je Branch selbst an – zurückspielen ließe es sich nicht sinnvoll. Die Konto-ids in
  `children.owner` bleiben in Produktion gültig; ginge das ganze Projekt verloren, melden sich die
  Eltern neu an, und die Geräte (Hauptquelle) laden ihre Daten wieder hoch.

**Prüfen** (bei jedem Release):

```bash
set -a; . ~/.config/mimi_mots/cloudflare.env; set +a
npx wrangler r2 object get mimimots-sicherung/neon/letzte.json --jurisdiction eu --remote --pipe
```

Datum von heute oder gestern, Zeilen plausibel (wie `count(*)` als Eigentümer).

**Lokal ausprobieren** (gegen die Vorschau, R2 nur lokal simuliert): `.dev.vars` aus
`.dev.vars.example` anlegen, `SICHERUNG_DATABASE_URL` = `SICHERUNG_URL_VORSCHAU`, dann

```bash
npx wrangler dev --test-scheduled --port 4271
curl "http://localhost:4271/__scheduled?cron=17+3+*+*+*"
npx wrangler r2 object get mimimots-sicherung/neon/letzte.json --jurisdiction eu --local --pipe
```

## Wiederherstellen (nie direkt in Produktion)

Ziel ist eine **neue, leere Datenbank** – kein neuer Branch (der kopierte die Daten). Für echte Daten im
Branch `production` des Projekts `mimi_mots` (dort passen die Konto-ids in `owner`), zum Üben mit
Testdaten im Branch `vorschau`.

1. Datenbank anlegen (Neon-Konsole oder API: Branch → Databases, Eigentümer `neondb_owner`), z. B.
   `wiederherstellung_20261209`. Ihre Adresse als `WIEDERHERSTELLEN_URL` in `neon.env`.
2. Stand holen (persönliche Daten: nur in den Scratch-Ordner, danach löschen):
   `npx wrangler r2 object get mimimots-sicherung/neon/<datum>.json.gz --jurisdiction eu --remote --file <scratch>/sicherung.json.gz`
3. `node scripts/wiederherstellen-vorbereiten.mjs <scratch>/sicherung.json.gz` – prüft, dass die
   Datenbank leer und nicht die der Produktion oder Vorschau ist, legt die Teile von Neon als Attrappe an
   (`auth.user_id()`, `neon_auth."user"` – die Migrationen setzen sie voraus) und spielt mit dbmate genau
   die Migrationen der Sicherung ein.
4. `node scripts/wiederherstellen.mjs <scratch>/sicherung.json.gz` – Vorlage aus dem Skill; bricht ab
   bei Produktion/Vorschau als Ziel, anderem Migrationsstand oder nicht leeren Tabellen.
5. Daten prüfen, mit Alex entscheiden: einzelne Datensätze in Produktion übernehmen (Normalfall) oder
   mehr. Datenbank und `WIEDERHERSTELLEN_URL` danach entfernen.

Hinweis Abgleich: Beim Einspielen setzt der Trigger `synced_at` auf die Zeit des Einspielens. Geräte
holen übernommene Zeilen deshalb neu ab, gleichen aber nach `changed_at` ab – ein Gerät mit neuerem
(falschem) Stand behält ihn. Wer ein Gerät zurücksetzen will, muss `changed_at` der übernommenen Zeilen
auf jetzt setzen.

## Notbremse

- **Falsche Migration in Produktion:** sofort melden; Neon-Restore des Branches `production` (Verlauf
  6 h) oder Sicherungs-Branch – mit Alex.
- **Zugangsdaten offengelegt:** Passwort der Rolle neu (`scripts/sicherung-rolle.mjs` bzw. Konsole),
  Secret und `neon.env` aktualisieren.
- **Sicherung fehlt** (`letzte.json` älter als gestern): Log des Crons im Cloudflare-Dashboard ansehen
  (Worker `mimimots` → Logs / Cron-Ereignisse), `wrangler tail`.
