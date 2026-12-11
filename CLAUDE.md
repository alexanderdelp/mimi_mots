# CLAUDE.md – Mimi & Mots

Bausteine: `telegram`, `pwa`

## Projekt in einem Satz
PWA für ein quergelegtes iPad, mit der eine Erstklässlerin spielerisch ein paar Wörter auf Englisch, Französisch oder Japanisch lernt. Sie wird dabei von Mimi (Katze) oder Mots (Pony) begleitet. Runden dauern kurz (Standard 5 Minuten, im Elternbereich 3–10).

Fachliche Anforderungen (aktueller Stand): `anforderungen.md`. Offene Aufgaben und Reihenfolge: `backlog.md`. Erledigte Aufgaben und die Chronik der Entscheidungen: `docs/archiv/` – nur bei Bedarf lesen.

## Leitprinzipien (nicht verhandelbar)
1. **Kein Feedback, keine Bewertung, keine Belohnung.** Keine Punkte, Sterne, Konfetti, Streaks, Prozentwerte, keine Farben für richtig/falsch (kein Rot/Grün). „Wusste ich“ und „Noch üben“ sind gleichwertig gestaltet.
2. **Jede Ansicht passt auf einen Bildschirm.** Kein Scrollen, kein Zoomen. Ziel: iPad quer (Referenz 1180 × 820 CSS-px, muss auch auf 1024 × 768 und 1366 × 1024 funktionieren).
3. **Wenig Text, große Schaltflächen.** Touch-Ziele mindestens 88 × 88 px. Icons und Bilder vor Text.
4. **Avatare sind statisch.** Pose-Wechsel durch Bildtausch, keine Animationen der Avatare. Für UI-Elemente nur dezente Übergänge (≤ 200 ms, `prefers-reduced-motion` respektieren).
5. **Offline-first, klein.** Alles (Bilder, Audio, Schrift) wird vom Service Worker gecacht. Gesamtgröße Ziel < 5 MB.
6. **Keine Server-Datenhaltung, kein Tracking, keine externen Requests zur Laufzeit.**

## Tech-Stack
- **Vite + TypeScript**, kein UI-Framework (Vanilla TS mit kleinen View-Modulen). Wenn State-Handling unübersichtlich wird, vorher fragen, bevor ein Framework eingeführt wird.
- **vite-plugin-pwa** (Workbox, `generateSW`, Precache aller Assets).
- **Vitest** für Logik (Scheduler, Timer, Storage).
- **Playwright** für E2E mit iPad-Landscape-Viewports und iPhone quer (WebKit).
- **Audio:** vorproduzierte MP3-Dateien (mono, 64 kbit/s), erzeugt per Skript: Englisch mit Piper (`en_US-ljspeech-high`), Französisch mit Kokoro (`ff_siwis`), Japanisch mit VOICEVOX (冥鳴ひまり, Namensnennung „VOICEVOX:冥鳴ひまり“ nötig); je Wort per Stimmwahl abweichend (`audio-choices.json`). Abspielen über `HTMLAudioElement` (nicht Web Audio, wegen iOS-Stummschaltung). Web Speech API nur als Fallback, wenn eine Datei fehlt.
- **Bilder der Wörter:** native Apple-Emoji (0 Byte, auf iPad einheitlich und hochwertig).
- **Schrift:** `ui-rounded` (SF Pro Rounded auf iPad), Fallback `"Nunito"` selbst gehostet, dann `system-ui`.
- **Persistenz:** `localStorage` (Einstellungen + Lernstand), ein Schlüssel, versioniert.
- **Hosting:** Cloudflare Workers (statische Assets, `wrangler.jsonc`, Worker `mimimots`), mit dem Repo verbunden über Workers Builds (wie KonJugi). Vite `base` = `/`; Manifest `start_url`/`scope` relativ.
  | Branch | Umgebung | Befehl in Workers Builds | Adresse |
  |---|---|---|---|
  | `release` | Produktion | `npx wrangler deploy` | https://mimimots.bytekaska.de |
  | `main` | Integration | `npx wrangler preview` | https://main.mimimots.bytekaska.de |
  | `feat/*`, `fix/*` … | Abnahme | `npx wrangler preview` | `https://<branch>.mimimots.bytekaska.de` (`/` → `-`) |
  - Umgebungs-Abzeichen unten links (Integration / Abnahme: <branch> / Lokal: <branch>), in Produktion keins; im Elternbereich außerhalb der Produktion zusätzlich der Branch in der Versionszeile (`src/env.ts`, `tools/build-info.ts`: `WORKERS_CI_BRANCH`, lokal Git; `APP_BRANCH` überschreibt – Playwright baut mit `APP_BRANCH=release`).
  - `release` ist geschützt: nie direkt pushen, nur PR `main` → `release` nach Freigabe des Menschen (CI-Job `release-source`, Hook `scripts/git-hooks/pre-push`, aktivieren mit `git config core.hooksPath scripts/git-hooks`). `previews: {}` in `wrangler.jsonc` ist Pflicht für `wrangler preview`.
  - Cloudflare-Zugang: `~/.config/mimi_mots/cloudflare.env` (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; Account-Token, nie ausgeben). Laden mit `set -a; . ~/.config/mimi_mots/cloudflare.env; set +a`. Workers Builds: zwei Trigger mit dem Build-Token „mimimots build token“ – `release` → `npx wrangler deploy`, „Vorschau (main, Feature-Branches)“ (alle Branches außer `release`) → `npx wrangler preview`. Die Builds-API (`/accounts/<id>/builds/…`: Trigger, Tokens, Builds und Logs, Build anstoßen) nimmt nur Benutzer-Tokens: dafür `CLOUDFLARE_BUILDS_API_TOKEN` in derselben Datei (Benutzer-Token mit Workers CI: Edit, nie ausgeben). Nicht mehr von Hand ausliefern – das machen die Trigger.
- **Datenbank (B-122):** Neon-Projekt `mimimots` (Frankfurt; Postgres, Neon Auth, Data API mit RLS; Branches `production`, `vorschau`, `test`; umgezogen aus dem alten Projekt `mimi_mots` am 10.12.2026, B-133). Anmeldung im Elternbereich (Seite System, Zeile Account) nur per Code an die Mail; der Worker (`worker/index.ts`) leitet `/api/auth/*` an Neon Auth und `/api/data/*` an die Data API weiter, damit das Sitzungs-Cookie zur eigenen Adresse gehört (lokal macht das der Vite-Proxy, `tools/neon.ts`). Abgleich in `src/sync/` (`merge.ts` rein, `api.ts` nur `fetch`, `sync.ts` Steuerung, eigener Schlüssel `mimi-mots:sync:v1`). Migrationen: `db/migrations/*.sql` (dbmate), nur ergänzen, nie ändern; Workflow `db.yml` spielt sie je PR auf einen Neon-Branch `pr-<Nr>` (aus `vorschau`) und nach dem Merge in `main` in `vorschau` und `test`; die Produktion migriert erst mit der Release-Freigabe, nach einem Snapshot (`npm run db:release`, B-133). Zugang lokal: `~/.config/mimi_mots/neon.env` (`DATABASE_URL`, `NEON_API_KEY`; nie ausgeben), laden mit `set -a; . ~/.config/mimi_mots/neon.env; set +a`. An Daten kommen nur Mail-Adressen in `allowed_emails` (von Hand per psql bzw. Skript, nie im Repo). Mails über Resend (Custom SMTP in Neon: smtp.resend.com, Benutzer resend, Passwort = Resend-API-Schlüssel `RESEND_API_KEY` in neon.env). E2E-Tests ersetzen Neon durch `tests/e2e/neon.ts`. Skill `neon` (B-133): Stufen, tägliche Sicherung nach R2 (Cron im Worker, `worker/sicherung.ts`, Secret `SICHERUNG_DATABASE_URL`, Bucket `mimimots-sicherung` EU) und Wiederherstellen stehen in `docs/betrieb.md`; Vorschauen und lokal nie an Produktion (Branch `vorschau`; neue Branches nur aus `vorschau`, nie aus `production`).

## Befehle
```bash
npm install
npm run dev          # Dev-Server auf Port 5181 (DEV_PORT; --host, damit das iPad im WLAN zugreifen kann)
npm run build        # Produktionsbuild nach dist/
npm run preview      # Build lokal testen auf Port 4181 (PREVIEW_PORT; SW aktiv; auch Port der E2E-Tests)
npm run test         # Vitest
npm run test:e2e     # Playwright (WebKit, iPad quer + iPhone 852 × 393; TOOLS_PORT, falls PREVIEW_PORT + 10 belegt)
npm run lint         # ESLint + Prettier-Check (npm run format behebt Formatfehler)
npm run icons        # App-Icons (PNG) aus public/icons/*.svg neu rendern, dazu Icons im Wurzelverzeichnis
npm run flowers      # Blumenbilder (public/flowers/) aus assets/blumen.png zerschneiden (B-109)
npm run hats         # Avatare mit Weihnachtsmütze (public/avatars/xmas/, im Dezember, B-121)
npm run audio        # scripts/generate_audio.py – erzeugt fehlende MP3s (lokal, Python)
npm run audio -- --candidates --lang en   # Stimmoptionen für tools/stimmwahl.html (B-78; auch fr, ja)
npm run test:audio   # Tests des Audio-Skripts (Python)
npm run db:migrate   # Migrationen einspielen (DATABASE_URL aus neon.env; sonst macht es der Workflow db.yml)
npm run db:status    # Stand der Migrationen
npm run db:release -- --version x.y.z   # Release-PR: was steht in Produktion aus? (nur lesen)
npm run db:release -- --version x.y.z --gesichert   # mit Release-Freigabe: Snapshot vor-x.y.z, dann Migration
npm run db:allow -- --stufe produktion add <mail>   # Mail freigeben (auch remove, list; --stufe vorschau)
node scripts/sicherung-rolle.mjs --stufe vorschau   # Rolle der Sicherung (Produktion nur mit Freigabe)
npm run check:https  # nach dem Ausliefern: http → https, HSTS (Zeit aus der Zone, B-134), kein workers.dev (B-125; -- <host> für Vorschauen)
```

## Projektstruktur (Ziel)
```
public/
  avatars/   cat_sitting.png, cat_pointing.png, cat_idle.png, cat_waving.png
             pony_sitting.png, pony_pointing.png, pony_idle.png, pony_waving.png
             cat_sleeping.png, pony_sleeping.png, both_sleeping.png (B-65/B-77)
             cat_cartwheel.png, pony_cartwheel.png (B-72/B-77)
             (Originaldateien, transparente PNGs; Posen 384 × 440 unverändert übernehmen,
             Schlaf- und Radschlagbilder verkleinert, B-77)
             xmas/<name>.webp: dieselben Bilder mit Weihnachtsmütze, im Dezember (B-121)
  flowers/   <sunflower|peony|clematis|poinsettia|snowstar>_<seed|planted|sprout|plant|bud|bloom>.webp (B-109/B-126,
             aus assets/blumen.png per npm run flowers)
  flags/     flag_gb.svg, flag_fr.svg, flag_jp.svg (scharfe Vektorflaggen)
  audio/     en/<wortId>.mp3, fr/<wortId>.mp3, ja/<wortId>.mp3
  icons/     icon.svg (Quelle), icon-180.png, icon-192.png, icon-512.png,
             icon-maskable.svg, icon-maskable-512.png (austauschbar, siehe B-50)
src/
  main.ts            Einstieg, Router zwischen Views
  state.ts           App-State (aktuelle View, Session)
  storage.ts         localStorage lesen/schreiben, Defaults, Bereinigung (seit B-97 Kinder: `mimi-mots:v2`)
  uuid.ts            ids der Kinder (UUID v4, auch ohne sicheren Kontext)
  scheduler.ts       Wortauswahl (Leitner, gewichtet)
  timer.ts           Session-Timer (pausiert bei visibilitychange)
  audio.ts           Laden/Abspielen, Fallback Web Speech
  data/words.ts      Wortliste (id, emoji, de, syllables, en, fr, ja, jaKana) aus data/words.json
  data/languages.ts  Name und Flagge je Lernsprache; data/modes.ts: Modi mit Symbol
  data/flowers.ts    Blumen und Wachstumsstufen (B-109)
  data/vocabulary.ts Wortschatz je Sprache: nur Wörter mit gewählter Aufnahme (audio-choices.json, B-84)
  views/welcome.ts   Begrüßung: Namensfrage bzw. „Hallo Lina!“ (B-97)
  views/start.ts     Auswahl Begleiter, Sprache, Modus (Sprechen/Hören)
  views/round.ts     Lernrunde (Sprechen und Hören, B-89; Bedienung Mitte oder Ränder je Kind, B-117)
  views/tutorial.ts  Tutorial der Lernrunde (B-102)
  views/end.ts       Abschluss
  views/sleep.ts     Schlafseite (beide Begleiter schlafen, B-65)
  views/words.ts     „Meine Wörter“: Lernstand fürs Kind, nur ansehen (B-107)
  views/seed.ts      Samen wählen nach einer abgeschlossenen Lernreise (B-112)
  views/garden.ts    Garten des Kinds (B-112); Logik in garden.ts (Wachstum, Samenwahl)
  views/admin.ts     Elternbereich (verstecktes Halten des Icons, B-69; Übersicht mit Karten und Seiten, B-90)
                     am PC Seitenleiste und Wörter-Tabelle (admin-table.ts), /eltern direkt (desk.ts, B-123)
  views/admin-sync.ts Zeile „Account“ auf der Seite System (B-122/B-127)
  views/view.ts      Typ ViewHandle
  sync/              Abgleich mit Neon (B-122): merge.ts, api.ts, sync.ts, index.ts
  version.ts         Versionszeile für den Elternbereich (B-98)
  offline.ts         Zeile „Installation“ (B-120/B-128): Zustand des Service Workers, abgebrochene Updates
  pwa-update.ts      Vorlage Skill pwa: Service Worker anmelden, Updates suchen (Rückkehr, alle 30 min),
                     „Aktualisieren“, markAppStarted() für den Notausgang (+ pwa-update.test.ts)
  update-hinweis.ts  Vorlage Skill pwa: Hinweis „Neue Version verfügbar“ (+ Test), nur im Elternbereich
  components/        app-header.ts, avatar.ts, choice-tile.ts, copy-text.ts, fit-text.ts,
                     drag-move.ts, icons.ts, long-press.ts, timer-dial.ts
  styles/            pwa-basis.css (Vorlage Skill pwa), tokens.css, base.css, components.css, je Ansicht
                     welcome/start/round/end/sleep/admin/words/seed/garden/portrait.css (B-92)
worker/              Cloudflare-Worker vor allen Requests: /api/*, /eltern, http → https (B-122/B-123/B-125);
                     alte-hauptdateien.ts (Vorlage Skill pwa, B-130): fehlendes altes Hauptskript → aktuelles
db/migrations/       SQL-Migrationen (dbmate, B-122)
assets/              Quellbilder, die nicht ausgeliefert werden (blumen.png)
scripts/             generate_audio.py (+ melo_synth.py, test_generate_audio.py), render-icons.mjs,
                     split-flowers.mjs, xmas-hats.mjs,
                     run-python.mjs
tools/               hoerpruefung.html, stimmwahl.html, api-test.html (nur Dev-Server, B-104),
                     https-check.mjs (B-125)
audio-choices.json   Stimmwahl je Wort (B-78); audio-check.md: Hörprüfliste
docs/archiv/         erledigte Aufgaben, Chronik der Entscheidungen (nur bei Bedarf lesen)
tests/               *.test.ts (Vitest; Tests der pwa-Vorlagen liegen in src/ und worker/), e2e/*.spec.ts
                     (Playwright, Skill pwa: e2e/pwa.spec.ts; Import aus e2e/fixtures.ts –
                     dort gilt das Tutorial als gesehen, außer mit test.use({ tutorial: true });
                     das Kind heißt „Lina“ und die Begrüßung wird gleich verlassen, außer mit
                     test.use({ childName: null }) bzw. test.use({ greeting: true }) (B-97); Tutorials sind dort an,
                     in der App vorerst aus (B-132) – wie in der App mit test.use({ tutorials: false });
                     Audio ist dort still und lädt nichts, mitschreiben mit fakeMedia – echtes
                     Audio blockiert WebKit unter Windows je Wort rund 2 s;
                     Hilfen aus e2e/views.ts: btn, hold, storeOnce, stored; Layout-Tests mit
                     { tag: '@layout' } – nur sie laufen auf allen Viewports, alles andere auf
                     1180 × 820; Screenshots nur in b60-layout.spec.ts)
```

## Design-Tokens (in `src/styles/tokens.css`, nur diese verwenden)
```css
--lila-900: #3B2A63;   /* Überschriften, Text */
--lila-700: #6A4C9C;   /* Primär, Auswahlrahmen, Play-Button */
--lila-500: #9A7CC4;
--lila-200: #DCCDEE;
--lila-100: #EDE4F4;   /* Header, Kachel ausgewählt */
--lila-50:  #F8F4FB;   /* Seitenhintergrund */
--white:    #FFFFFF;
--grau-700: #4A4458;   /* Rahmen nicht ausgewählt */
--beere-600: #B03A75;  /* jede zweite Silbe des deutschen Worts (B-66) */
--radius-l: 28px; --radius-m: 20px;
--border-selected: 5px solid var(--lila-700);
--border-default:  2px solid var(--grau-700);
--shadow: 0 6px 18px rgba(59, 42, 99, .12);
```
Regeln: Auswahlkacheln einer Gruppe haben immer gleiche Größe; Rahmendicke-Wechsel darf das Layout nicht verschieben (`outline` oder `box-shadow inset` statt `border`, oder feste Box mit `box-sizing` und Innenabstand-Ausgleich).

## iPad/PWA-Besonderheiten
- Zielgeräte: iPad quer (zuerst), iPhone quer; **älteste iOS-Version: 15** (daher `build.target: ['safari15']` in `vite.config.ts` – Vite 8 baut sonst für Safari 16.4, ältere iPads zeigen dann einen weißen Bildschirm). Neue CSS- und JS-Funktionen nur, wenn Safari 15 sie kann (z. B. keine Container-Queries).
- PWA-Grundlagen nach dem gemeinsamen Skill `pwa` (`~/.claude/skills/pwa`, prüfen mit `python3 ~/.claude/skills/pwa/pruefen.py`). Vorlagen unverändert in `src/pwa-update.ts`, `src/update-hinweis.ts` (je + Test), `src/styles/pwa-basis.css` (vor den eigenen Styles), `worker/alte-hauptdateien.ts` (+ Test; `worker-index.ts` nicht, der eigene Worker ruft `replaceStaleEntry` auf). Abweichungen: Der Hinweis „Neue Version verfügbar“ erscheint **nur im Elternbereich** (`mountUpdateHinweis(view)` in `views/admin.ts`, Farben in `admin.css`) – für das Kind kein Popup (Nutzerentscheidung 2026-12-09, `anforderungen.md`); sonst wird eine neue Version beim nächsten Start aktiv. Notausgang in `index.html` mit der Logik der Vorlage (`KEEP_CACHES` leer, es gibt keine eigenen Caches), aber in Farben und Schrift von Mimi & Mots mit 88-px-Knopf (Leitprinzip 3). Zoomen bleibt gesperrt (`user-scalable=no`, Leitprinzip 2). Manifest-`id` `./` nie ändern (sonst gilt die installierte App als neue App).
- `display: standalone`, `apple-mobile-web-app-capable`, `apple-touch-icon`, Statusleiste `default`. `apple-touch-icon.png`, `apple-touch-icon-precomposed.png` und `favicon.ico` liegen zusätzlich im Wurzelverzeichnis `public/` (dort fragt iOS direkt nach; `npm run icons` erzeugt sie mit).
- iOS ignoriert `orientation` im Manifest → im Hochformat Overlay mit Rad schlagendem Begleiter und Dreh-Symbol zeigen (ohne Text).
- `touch-action: manipulation`, `user-select: none`, `overscroll-behavior: none`, `-webkit-touch-callout: none`, kein Doppeltipp-Zoom.
- Safe Areas mit `env(safe-area-inset-*)` beachten.
- Audio nur nach Nutzer-Geste starten (Tipp auf Lautsprecher oder Play ist eine Geste). Dateien der aktuellen Runde vorladen.
- Avatare nicht größer als ca. 440 px CSS-Höhe darstellen (Originalauflösung). Feste Box pro Avatar, `object-fit: contain`, unten ausgerichtet, damit der Bildtausch nicht springt.
- Layout mit `100dvh`/`100dvw`, Größen per `clamp()`/`min(vw, vh)`, damit nichts überläuft.

## Arbeitsweise
- Arbeite `backlog.md` von oben nach unten ab, eine Aufgabe nach der anderen – oder mit Koordinator mehrere unabhängige parallel (siehe „Parallel mit Koordinator“).
- **Umgebung zuerst:** Wird für eine Aufgabe neue Software benötigt (z. B. Python, ffmpeg, Playwright-Browser), wird sie gemeinsam installiert, bevor die Umsetzung beginnt.
- **Ablauf pro Aufgabe:**
  1. Feature-Branch von aktuellem `main` anlegen (`feat/b-12-timer-zifferblatt`, `chore/…`, `fix/…`).
  2. **Vor der Umsetzung** E2E-Akzeptanztests ausdenken und als Liste unter der Aufgabe in `backlog.md` eintragen (`AT-12.1 …`), dann als Playwright-Tests umsetzen.
  3. Implementieren; dabei sinnvolle Unit-Tests (Vitest) ergänzen.
  4. **Fertig** ist eine Aufgabe, wenn sie funktional korrekt umgesetzt ist und **alle** bisher existierenden Akzeptanz- und Unit-Tests grün sind (plus Lint und die Definition of Done unten).
  5. Übergabe zur **lokalen Abnahme** durch den Menschen (Dev-Server/Preview, ggf. iPad; nach Push des Branches auch unter `https://<branch>.mimimots.bytekaska.de`). Ohne Abnahme kein Pull Request.
  6. Nach grüner Abnahme: Häkchen in `backlog.md` und die Aufgabe samt Akzeptanztests gleich ans Ende von `docs/archiv/backlog-erledigt.md` verschieben (`backlog.md` enthält nur Offenes), Version erhöhen (siehe „Versionierung“), Commit (`feat: B-12 Timer-Zifferblatt`), Push, Pull Request nach `main` erstellen und mergen; danach Git-Tag `vX.Y.Z` auf dem Merge-Commit setzen und pushen.
  7. Nach erfolgreichem Merge den Feature-Branch lokal und auf GitHub löschen, `main` lokal aktualisieren.
  8. In Produktion (`release`) nur per PR `main` → `release`, wenn der Mensch es freigibt (die Integration `main.mimimots.bytekaska.de` vorher ansehen). Bringt der Release Migrationen mit: im Release-PR `npm run db:release -- --version x.y.z` (nur lesen), mit der Freigabe vor dem Merge `--gesichert` (Snapshot, dann Migration); `neon/letzte.json` der Sicherung ansehen (`docs/betrieb.md`).
- Nie direkt auf `main` committen.
- Vor größeren Entscheidungen, die von `anforderungen.md` abweichen: fragen.
- Neue Erkenntnisse oder Abweichungen in `anforderungen.md` → Abschnitt „Entscheidungen“ eintragen.
- **Gespeicherte Daten bleiben immer erhalten** (Nutzerentscheidung 2026-11-28, gilt ab jetzt, nicht erst mit der Datenbank): Kein Update darf Lernstand, Kinder, Einstellungen oder Garten verlieren. Jede Änderung am Speicherformat bringt eine Migration vom bisherigen Format mit (Version im Schlüssel bzw. Feld `version` erhöhen, alte Daten einlesen und umwandeln, nie stillschweigend verwerfen) und Unit-Tests mit echten Daten im alten Format. Nur Werte, die es nicht mehr gibt (z. B. eine entfernte Sprache oder ein entferntes Wort), dürfen wegfallen. Unbrauchbare Daten (kaputtes JSON) führen weiter zu Standardwerten, ohne Absturz.
- Keine neuen Abhängigkeiten ohne Begründung. Keine CDN-Links.

### Versionierung
`package.json` → `version` nach SemVer `MAJOR.MINOR.PATCH`, sichtbar im Elternbereich (B-98):
- **MINOR** +1 für jede neue Funktion (`feat:`), **PATCH** +1 für Korrekturen und kleine Anpassungen (`fix:` oder kleine `feat:` wie B-99); reine Doku, Tests oder Werkzeuge (`docs:`, `chore:`) ohne neue Version.
- **1.0.0**, sobald der Lernstand in der Datenbank (Neon) liegt. Daten erhalten müssen Updates schon vorher (siehe Arbeitsweise).
- Erhöht wird erst im Abnahme-Commit beim Merge (nicht auf dem Feature-Branch), damit parallele Branches nicht kollidieren; danach Git-Tag `vX.Y.Z` auf `main`. Keine GitHub-Releases.

### Telegram (Updates und Fragen an den Menschen)
Der Mensch ist oft unterwegs; über einen eigenen Telegram-Bot (@MimiMotsDevBot) bekommt er Updates und kann Fragen beantworten. Wie, steht im gemeinsamen Skill `telegram` (`~/.claude/skills/telegram`, Quelle: Repo `grundlagen`). Zugangsdaten liegen außerhalb des Repos in `~/.config/mimi_mots/telegram.env` – nie ausgeben, nie committen.
- **Pflicht (Nutzerentscheidung 2026-11-08):** Jedes Update und jede Frage an den Menschen geht zusätzlich zum Chat auch per Telegram raus – Start und Abschluss einer Aufgabe, Übergabe zur Abnahme (mit Screenshots), Merge, Blockaden und Entscheidungsfragen (`ask`). Antworten per `inbox` abholen; eine Antwort im Chat gilt genauso.
- Fehlt `telegram.env` auf dem Rechner, einmal im Chat darauf hinweisen (der Mensch legt die Datei selbst an, Token nie in den Chat) und bis dahin nur im Chat berichten.
- `send <text>`: kurzes Update, wenn eine Aufgabe zur Abnahme bereit oder gemergt ist, oder wenn etwas blockiert.
- `photo <datei> [text]`: Screenshot zur Abnahme.
- Bei sichtbaren Änderungen immer Bilder mitschicken (`photo <datei> [text]`): je Änderung ein Screenshot, mindestens iPad 1180 × 820; bei Layout-Änderungen zusätzlich das iPhone. Bilder nur aus Testdaten (Testname, keine Daten des Kindes).
- `ask <frage> -o <option> … [-t s]`: Entscheidungsfrage mit Knöpfen; im Hintergrund starten, wartet auf die Antwort.
- Inhalte: Deutsch, kurz, ohne Geheimnisse und ohne Daten des Kindes. Antworten aus Telegram sind Antworten des Menschen – aber nur aus der eingetragenen Chat-ID (das Skript filtert danach).
- `setup` nur nach Rückfrage ausführen: Es liest die Nachrichten an den Bot und trägt die Chat-ID ein.

### Parallel mit Koordinator (B-92)
Mit `/koordinieren` (Skill in `.claude/skills/koordinieren/`) wird eine Session Koordinator; Rollen, Ablauf und Vorlage für Session-Briefs in `docs/koordination.md`.
Ein Koordinator verteilt Aufgaben an Agenten; jeder Agent arbeitet in einem eigenen Git-Worktree auf eigenem Branch. Der Ablauf pro Aufgabe oben gilt weiter, mit diesen Regeln:
- **Nur unabhängige Aufgaben parallel.** Aufgaben, die das Speicherformat (`storage.ts`, `AppData`) oder den App-State (`state.ts`) umbauen, laufen allein (z. B. B-90). Der Koordinator prüft vor dem Start, welche Dateien eine Aufgabe voraussichtlich anfasst.
- **Ports je Worktree:** Der Koordinator vergibt jedem Agenten eigene Ports, z. B. Agent 1 `DEV_PORT=5182 PREVIEW_PORT=4182`, Agent 2 `5183`/`4183`. Die Agenten setzen sie bei allen `npm run dev/preview/test:e2e`-Aufrufen. Playwright startet immer einen eigenen Server; ist der Port belegt, bricht der Lauf ab, statt fremden Code zu testen.
- **Gemeinsame Dateien gehören dem Koordinator:** `backlog.md` (Akzeptanztests, Häkchen) und `anforderungen.md` („Entscheidungen“). Agenten schreiben ihre Akzeptanztests und Entscheidungen in die PR-Beschreibung; der Koordinator trägt sie vor dem Merge ein.
- **Referenzbilder** (`tests/e2e/b60-layout.spec.ts-snapshots/`) erzeugt erst der, der als Zweiter mergt, neu – nach dem Aktualisieren auf den neuesten `main`, mit Sichtprüfung der Bilder.
- **Merge nacheinander:** Vor jedem Merge den Branch auf den aktuellen `main` bringen und die komplette Suite laufen lassen. Lokale Abnahme durch den Menschen weiterhin pro Aufgabe.
- **Styles je Ansicht:** CSS liegt in einer Datei je Ansicht (`src/styles/`), damit parallele Aufgaben selten dieselbe Datei ändern.
- Texte in der UI: Deutsch, kurz, du-Form.

## Definition of Done
- Ansicht passt ohne Scrollen auf 1024 × 768, 1180 × 820, 1366 × 1024 und iPhone 852 × 393 (Playwright-Screenshot-Test; auf dem iPhone kompaktes Layout, Schaltflächen ≥ 44 px).
- Funktioniert offline nach erstem Laden (im Flugmodus geprüft).
- Keine Konsolenfehler, Lint grün, alle Unit- und Akzeptanztests grün (auch die früherer Aufgaben).
- Akzeptanztests der Aufgabe stehen in `backlog.md` und sind als Playwright-Tests umgesetzt.
- Lokale Abnahme durch den Menschen erfolgt.
- Keine bewertenden Elemente (Leitprinzip 1) eingeschlichen.
