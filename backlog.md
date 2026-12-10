# Backlog – Mimi & Mots

Reihenfolge = Umsetzungsreihenfolge. Häkchen setzen, wenn Definition of Done (siehe `CLAUDE.md`) erfüllt und die lokale Abnahme erfolgt ist.

Vor Beginn einer Aufgabe werden ihre E2E-Akzeptanztests als `AT-<Nr>.<n>` direkt unter der Aufgabe ergänzt.

Erledigte Aufgaben samt Akzeptanztests stehen im Archiv `docs/archiv/backlog-erledigt.md` (nur bei Bedarf lesen).

## Offen
- [ ] **B-133 Neon absichern (Skill neon)**: Abnahme-Vorschauen schreiben heute in den echten Lernstand (`previews.vars` = Produktion, Bekannter Fehler „Vorschau an echten Daten“), PR-Branches der Datenbank kopieren echte Daten, eine Sicherung gibt es nicht. Ziel: Vorschau und lokal an einer eigenen Datenbank mit Testkonten, PR-Branches aus der Vorschau, tägliche Sicherung nach R2 mit geübter Wiederherstellung (`docs/betrieb.md`). Keine sichtbare Änderung in der App, deshalb Unit-Tests und Prüfungen gegen die echte Vorschau statt Playwright.
  - AT-133.1 Vorschauen (`previews.vars`) und der lokale Proxy zeigen auf einen anderen Neon-Endpunkt als Produktion (`tests/worker.test.ts`).
  - AT-133.2 Auf der Abnahme-Vorschau meldet sich ein Testkonto an und gleicht ab; der Eintrag taucht in Produktion nicht auf (live, auf Produktion nur lesend).
  - AT-133.3 Der Cron sichert `allowed_emails`, `children` und `word_progress` nach R2 und schreibt `neon/letzte.json`; anderer Cron, fehlender Bucket oder fehlendes Secret: nichts passiert; ein Fehler lässt den Lauf fehlschlagen und die Ablage unverändert (`tests/sicherung.test.ts`, lokal mit `wrangler dev --test-scheduled`).
  - AT-133.4 Die Rolle der Sicherung sieht trotz RLS alle Zeilen und darf nichts ändern; die Zeilen als Eigentümer und als Rolle sind gleich (`scripts/sicherung-rolle.test.ts`, live).
  - AT-133.5 Wiederherstellen: neue Datenbank, Attrappe der Neon-Teile, `dbmate up` bis zum Stand der Sicherung, dann `wiederherstellen.mjs` – alle Zeilen gleich, `synced_at` neu (`tests/sicherung.test.ts`, einmal echt geübt).
  - AT-133.6 Cron und Bucket stehen nur oben in `wrangler.jsonc`, nie im Block `previews`; `.dev.vars` ist nicht im Repo (`tests/worker.test.ts`).
  - AT-133.7 PR-Branches der Datenbank entstehen aus `vorschau`, nie aus `production`; ohne Branch `vorschau` bricht der Job ab (`db.yml`).
  - AT-133.8 Umzug nach `mimimots` (nur mit Freigabe): Zeilen je Tabelle alt = neu, jedes Kind gehört nach der Neuanmeldung wieder demselben Konto (über die Mail), Anmeldung und Abgleich auf dem iPad, erste Sicherung aus dem neuen Projekt.
- [ ] **B-116 Tutorials überarbeiten** (Beobachtung im Praxistest B-62, 2026-11-14): Das Tutorial verwirrt noch. (1) Man sieht Buttons, kann sie aber nicht benutzen: Mal schaltet nur „Weiter“ in der Sprechblase weiter, mal spielt der Lautsprecher, und „Wusste ich“/„Noch üben“ tun nichts (B-95). (2) Der Blick springt ständig hin und her: eingekreister Button, dann die Sprechblase mit dem „Weiter“-Button, dann der nächste Button. (3) Mit zehn Schritten ist das Tutorial vielleicht zu lang. Ziel: Was zu sehen ist, lässt sich auch benutzen, und die Aufmerksamkeit bleibt an einer Stelle. Ideen zum Klären: Das Kind tippt den eingekreisten Button selbst an, dadurch geht es weiter (kein eigener „Weiter“-Button, es sei denn, ein Schritt hat kein Ziel). Alles, was in diesem Schritt nicht dran ist, wird ausgeblendet oder deutlich gedämpft statt nur unscharf. Weniger Schritte (z. B. Karte → Lautsprecher → „Wusste ich“/„Noch üben“ zusammen → Los geht’s), die Uhr eher weglassen. Vorher klären: Welche Schritte bleiben, und wie wird der Fehler aus B-95 vermieden (Antippen der Antwort-Buttons ging weiter und verwirrte)? Hängt mit B-117 zusammen (wo die Buttons liegen).

## Später
- Themenwahl (Tiere, Essen …) · Eigene Illustrationen statt Emoji
- **Weitere Sprachen** – die Startseite zeigt seit B-118 drei Sprachkacheln in einer Reihe (Englisch, Französisch, Japanisch); für eine vierte Sprache das Raster der Startseite anpassen.
- **Tiere im Elternbereich aktivieren/deaktivieren** – Grundlage dafür, später aus mehreren Tieren auszuwählen.
- **Mehr Wörter, vor allem Verben**: Viele Verben lassen sich mit Apple-Emoji zeigen, z. B. laufen 🏃, schwimmen 🏊, schlafen 😴, essen 🍽️, trinken 🥤, tanzen 💃, singen 🎤, lesen 📖, schreiben ✍️, malen 🎨, kochen 🧑‍🍳, lachen 😂, weinen 😢, klatschen 👏, umarmen 🤗, Rad fahren 🚴, klettern 🧗, turnen 🤸, winken 👋, baden 🛁. Fremdwort im Infinitiv (to run, courir, correre, 走る). Vorher klären: Emojis auf dem iPad prüfen (mehrdeutige weglassen), Aufnahmen per Stimmwahl, ggf. Kategorie „Verben“ für die Themen-Schnellauswahl.
  - Weitere Nomen (gesammelt 2026-11-14; eindeutiges Emoji, kurz, kindnah; Reihenfolge en, fr, it, ja):
    - Tiere: 🐑 Schaf (sheep, le mouton, la pecora, ひつじ), 🐔 Huhn (chicken, la poule, la gallina, にわとり), 🐢 Schildkröte (turtle, la tortue, la tartaruga, かめ), 🦒 Giraffe (giraffe, la girafe, la giraffa, きりん), 🐒 Affe (monkey, le singe, la scimmia, さる), 🐝 Biene (bee, l’abeille, l’ape, はち), 🐌 Schnecke (snail, l’escargot, la lumaca, かたつむり), 🦊 Fuchs (fox, le renard, la volpe, きつね), 🐧 Pinguin (penguin, le pingouin, il pinguino, ペンギン; fachlich heißt er fr le manchot – mit dem Menschen klären), 🦉 Eule (owl, le hibou, il gufo, ふくろう).
    - Essen: 🍇 Trauben (grapes, le raisin, l’uva, ぶどう), 🍉 Wassermelone (watermelon, la pastèque, l’anguria, すいか), 🍅 Tomate (tomato, la tomate, il pomodoro, トマト), 🥔 Kartoffel (potato, la pomme de terre, la patata, じゃがいも), 🍕 Pizza (pizza, la pizza, la pizza, ピザ – leicht zum Mutmachen), 🍫 Schokolade (chocolate, le chocolat, il cioccolato, チョコレート).
    - Körper: 👁️ Auge (eye, l’œil, l’occhio, め), 👂 Ohr (ear, l’oreille, l’orecchio, みみ), 👄 Mund (mouth, la bouche, la bocca, くち), 🦶 Fuß (foot, le pied, il piede, あし).
    - Natur: 🌈 Regenbogen (rainbow, l’arc-en-ciel, l’arcobaleno, にじ), ☁️ Wolke (cloud, le nuage, la nuvola, くも), ❄️ Schnee (snow, la neige, la neve, ゆき).
    - Dinge und Fahrzeuge: 🎁 Geschenk (present, le cadeau, il regalo, プレゼント), 🧸 Teddy (teddy bear, le nounours, l’orsacchiotto, くま), 🛏️ Bett (bed, le lit, il letto, ベッド), 🪑 Stuhl (chair, la chaise, la sedia, いす), 🔑 Schlüssel (key, la clé, la chiave, かぎ), ✏️ Bleistift (pencil, le crayon, la matita, えんぴつ), ✈️ Flugzeug (plane, l’avion, l’aereo, ひこうき), 🚌 Bus (bus, le bus, l’autobus, バス).
    - Familie: 👶 Baby (baby, le bébé, il bebè, あかちゃん), 👵 Oma (grandma, la mamie, la nonna, おばあちゃん), 👴 Opa (grandpa, le papi, il nonno, おじいちゃん).
    - Bewusst weggelassen: 👃 Nase (ja はな wie Blume), 🦷 Zahn (ja は) und 🔥 Feuer (ja ひ) – einsilbig und beim Hören kaum zu unterscheiden; 🎈 Luftballon (fr le ballon wie Ball).
