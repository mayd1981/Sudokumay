# Bestenliste (High Scores) – Kurzdesign

Datum: 2026-12-16 · Status: zur Freigabe

## Warum

Sudoku hat bisher keine Bestzeiten. Für Familie und Freunde soll es eine
gemeinsame Bestenliste geben: Wer löst eine Variante am schnellsten? Die
Liste soll sich schnell anfühlen und auch bei wackligem Netz oder offline
nicht stören.

## Ziele / Nicht-Ziele

**Ziele**
- Gemeinsame Top-10-Bestenliste je klassischer Variante, abrufbar im Spiel.
- Persönliche Bestzeit auf jedem Gerät, sofort und offline sichtbar.
- Ergebnis nach dem Lösen mit Namen eintragen; Rang wird angezeigt.
- Offline-/Fehlerfall: Ergebnis wird lokal vorgemerkt und später automatisch
  nachgesendet (idempotent, keine Doppeleinträge).
- **Nie warten – echt asynchron:** Kein Teil der Oberfläche wartet auf
  Netzwerk (kein blockierender Spinner, keine Aktion, die auf eine Antwort
  wartet; Netzaufrufe laufen ausschließlich im Hintergrund und aktualisieren
  nur nachträglich).
- Kein neuer Anbieter: Google Apps Script + Google Sheet (wie Kakoomay).

**Nicht-Ziele**
- Keine Benutzerkonten, kein Login, keine Ranglisten über Geräte hinweg
  außer der einen gemeinsamen Liste.
- Keine Kinder-Varianten in der Bestenliste (4×4, 6×6 haben keinen Timer und
  sind Lernmodi). Es gibt nur die 5 klassischen Varianten: sehrleicht, leicht,
  mittel, schwer, extrem.
- Kein echtes Anti-Cheat: Das Spiel läuft im Browser, der Server prüft nur
  Plausibilität. Für Familie/Freunde ausreichend.

## Ansätze (entschieden)

- **A Cloudflare Worker + D1** – schnell und robust, aber neues Konto/CLI.
- **B Supabase** – schnell, aber Free-Projekt pausiert nach 7 Tagen.
- **C Google Apps Script + Sheet** – gewählt: kein neuer Anbieter, Code als
  Vorlage aus Kakoomay vorhanden; Nachteile (Kaltstart 1–4 s, Lock) werden
  clientseitig abgefedert (Timeouts, Offline-Warteschlange, Cache).

## Backend: `apps-script/Code.gs`

Google Sheet mit Blatt „Scores“, Spalten:
`id | zeitpunkt | variante | name | zeit_s | fehler | hinweise | gesperrt`
(`id`/`name` als Text formatieren; `gesperrt = TRUE` blendet aus; Zeile löschen
löscht den Eintrag – Verwaltung direkt in der Tabelle).

**`doGet(e)`** – `?op=board&v=<variante>`
- Antwort `{ ok:true, list:[{id, n, t, m, h}, …] }`, Top 10.
- Sortierung: `zeit_s` aufsteigend, dann `fehler`, dann älterer Eintrag zuerst.
- `gesperrt` wird übersprungen.
- `CacheService.getScriptCache()`, 30 s pro Variante (macht wiederholte
  Aufrufe schnell); POST löscht den Cache-Eintrag der Variante.

**`doPost(e)`** – JSON im Body (`Content-Type: text/plain;charset=utf-8`,
kein CORS-Preflight), Felder `{ id, v, n, t, m, h }`
- Prüfung: `v` ∈ 5 klassische Varianten; `id` = 4–40 Zeichen `[a-z0-9]`;
  `n` = 2–12 Zeichen `[A-Za-zÄÖÜäöüß0-9 _-]` (getrimmt, Mehrfach-Leerzeichen
  zusammengezogen); `t` ganzzahlig 10 s … 6 h; `m`, `h` ganzzahlig 0…99.
- Blockliste für Namen (wie Kakoomay) → Eintrag wird mit `gesperrt=TRUE`
  gespeichert, aber nie angezeigt.
- `LockService.getScriptLock().waitLock(10000)`.
- Doppelte `id` → `{ ok:true, duplicate:true, rank }` (idempotent).
- Antwort nach dem Speichern: `{ ok:true, rank }` (`rank` = 1 + Anzahl
  aktiver Einträge mit kleinerer Zeit; gleiche Zeiten teilen sich den Rang).

**Fehlerantworten:** immer `{ ok:false, error:"…" }` mit HTTP 200 (Apps
Script kann keine Statuscodes setzen); Client wertet `ok` aus.

## Client: `sudoku.html` (Single-File bleibt)

- Neue Konstante `SCORE_URL` ganz oben im Skript. Leer = rein offline
  (lokale Bestzeiten, keine Namenseingabe, keine Netz-Aufrufe). Die
  Deployment-URL tragen wir nach dem Apps-Script-Deploy dort ein.
- **`localStorage`-Schlüssel**
  - `sudoku.bests.v1` – persönliche Bestzeit je Variante: `{t, m, h, date}`.
  - `sudoku.pending.v1` – Warteschlange nicht gesendeter Ergebnisse.
  - `sudoku.name` – zuletzt benutzter Name (vorausgefüllt).
- **Sieg (klassische Variante):** `checkWin()` speichert lokale Bestzeit
  (besser bei kleinerer Zeit; bei Gleichstand weniger Fehler). Overlay zeigt
  wie bisher Titel/Zeit plus „Deine Bestzeit: mm:ss“, dazu (wenn `SCORE_URL`
  gesetzt und noch nicht für dieses Spiel gesendet):
  - Namensfeld (2–12 Zeichen, vorausgefüllt, `maxlength=12`) und
    „In Bestenliste eintragen“;
  - „Bestenliste“-Button;
  - „Neues Spiel“.
  - Klick auf „Eintragen“: sofort in `sudoku.pending.v1` vormerken und
    Anzeige „Wird im Hintergrund gesendet“; Antwort ersetzt den Text später
    durch „Platz X · Name“ (bzw. „Du stehst schon in der Liste“), sonst
    bleibt es bei „vorgemerkt“ und die Warteschlange sendet erneut.
  - Jedes Spiel bekommt eine einmalige `scoreId` (`[a-z0-9]{4,40}`, aus
    `crypto.getRandomValues`), damit erneutes Senden keine Doppel erzeugt.
- **Overlay erweitern:** `showOverlay()` bekommt einen optionalen
  Inhalts-Container (`#ov-body`) für Eingabefeld/Tabelle; Fokus-Falle,
  `inert` und Escape-Dialogverhalten bleiben.
- **Bestenliste-Ansicht** (Button „🏆 Bestenliste“ in der Toolbar; in
  Kinder-Varianten ausgeblendet, ebenso im Kinder-Sieg-Overlay):
  - Varianten-Auswahl (5 klassische, vorausgewählt = aktuelle Variante),
  - Tabelle Top 10: Platz | Name | Zeit | Fehler (mit `<table>`/Caption),
  - „Deine Bestzeit“ aus lokalen Daten,
  - Statuszeile (reiner Text, nicht blockierend): „aktualisiert …“ /
    „Keine Verbindung – nur lokale Bestzeiten“ / „N Ergebnis(se) warten auf
    das Senden“,
  - Abruf per `fetch` mit `AbortController`-Timeout (GET 6 s, POST 8 s) im
    Hintergrund; Ergebnis lokal gecacht, damit erneutes Öffnen sofort
    anzeigt und still aktualisiert.
- **Warteschlange senden:** beim Start, bei `online`-Event und beim Öffnen
  der Bestenliste – nacheinander, Eintrag erst nach `ok`/`duplicate`
  entfernen; bei Netzfehler abbrechen und später erneut versuchen.

## Nie warten – echt asynchron (verbindlich)

- **Kein UI-Pfad wartet auf Netz:** Start, Rendern, Timer, Eingabe,
  Sieg-Overlay, Bestenliste und Dialoge sind vollständig synchron/lokal.
  Es gibt kein `await fetch` (und kein `.then`-Ketten, die eine Anzeige
  verzögern) in irgendeinem dieser Pfade. Netzaufrufe werden gestartet und
  laufen im Hintergrund; ihr Ergebnis ändert nur nachträglich Daten und
  Text (Rank, Liste, Status).
- **Optimistisch statt wartend:** Ein Ergebnis wird beim Klick auf
  „Eintragen“ sofort lokal als vorgemerkt gespeichert und die Oberfläche
  ist sofort fertig („Wird im Hintergrund gesendet“). Der Button bleibt
  nicht hängen und sperrt nichts; kommt die Antwort, wird der Text zu
  „Platz X · Name“; kommt keine, bleibt es bei „vorgemerkt“ und die
  Warteschlange übernimmt. Kein Spinner, kein `aria-busy` für Netz,
  keine deaktivierten Bedienelemente, die auf eine Antwort warten.
- **Harte Timeouts nur für die Hintergrund-Anfrage:** `fetch` immer mit
  `AbortController`; `GET_TIMEOUT_MS = 6000`, `POST_TIMEOUT_MS = 8000`.
  Sie begrenzen nur, wie lange ein Hintergrundaufruf offen bleibt – auch
  bei stumm hängendem Netz (Captive Portal, Funkloch), nicht nur bei
  `navigator.onLine === false`. Die Oberfläche ist davon unberührt.
- **Bestenliste öffnet sofort:** Rendern synchron aus lokalen Bestzeiten +
  zuletzt gecachter globaler Liste (falls vorhanden). Die Aktualisierung
  läuft danach im Hintergrund und tauscht nur die Tabellenzeilen aus;
  Status ist reiner Text („aktualisiert …“ → „Keine Verbindung – nur
  lokale Bestzeiten“). Variante wechseln zeigt sofort den lokalen/cacheten
  Stand der neuen Variante und stößt den Abruf im Hintergrund an.
- **Warteschlange strikt entkoppelt:** Abarbeiten im Hintergrund, nie zwei
  Flush-Läufe gleichzeitig, kein Retry-Sturm (nur bei Start, `online`,
  Öffnen der Bestenliste; ein Fehlschlag beendet den Lauf). Sie teilt sich
  keine Zustände mit dem Spiel und kann dieses nie aufhalten.
- **Offline-Start:** Die PWA lädt aus dem Service-Worker-Cache; fehlende
  Netzverbindung führt nur zu „keine Verbindung“-Hinweisen, nie zu einer
  hängenden oder wartenden Ansicht.
- **Barrierefreiheit/Themes:** alle neuen Flächen nutzen bestehende Tokens
  (keine festen Farben); Kontraste in allen 7 Themes ≥ 4.5:1 für Text;
  Ergebnis/Rang werden über `#live` angesagt; Tastaturbedienung der Dialoge
  bleibt; `@media (prefers-reduced-motion)` unverändert.
- **Versionierung:** `version.js` auf `1.1.0` erhöhen, damit der
  Service-Worker-Cache die neue `sudoku.html` ausliefert.
  `apps-script/Code.gs` gehört nicht in den SW-Cache.

## Aufteilung / was beim Bauen zu tun ist

1. `apps-script/Code.gs` schreiben (mit Kopfkommentar: Sheet anlegen,
   Erweiterungen → Apps Script, Deploy → Web App → Ausführen als „Ich“,
   Zugriff „Jeder“).
2. Client in `sudoku.html`: `SCORE_URL`, lokale Bestzeiten, Sieg-Overlay mit
   Namenseingabe, Bestenliste-Overlay, Timeouts, Warteschlange, Styles.
3. Tests (Playwright, außerhalb des Repos): Netzwerk gemockt –
   - Sieg mit Eintrag → Rank wird angezeigt, lokale Bestzeit gespeichert;
   - POST schlägt fehl → pending, Flush sendet später genau einmal;
   - GET fehlschlägt/Timeout → Bestenliste zeigt lokale Bestzeit + Hinweis;
   - **Netz hängt stumm** (Route antwortet nie, `navigator.onLine` bleibt
     true) → Spiel startet, Timer läuft, Sieg-Overlay erscheint sofort;
     „Eintragen“ ist sofort fertig (vorgemerkt), Bestenliste öffnet sofort,
     Variante wechseln/Neues Spiel/weiter spielen reagieren ohne Verzögerung,
     während GET/POST offen sind; GET/POST brechen nach 6 s / 8 s ab,
     Status „Keine Verbindung“, Eintrag bleibt in der Warteschlange, kein
     Spinner bleibt stehen;
   - **Langsame Antwort** (Antwort kommt nach 4 s) → Bedienung und Anzeige
     sind in der Zwischenzeit voll reagierfähig, erst danach erscheinen
     Rang/Liste;
   - `SCORE_URL` leer → keine Anfragen, alles lokal;
   - Kinder-Varianten: kein Button, kein Eintrag;
   - alle 7 Themes: axe ohne Verstoß, Kontraste geprüft; 320 px & 200 % Zoom.
4. Nutzer-Schritte: Google Sheet + Deploy, `/exec`-URL mitteilen; ich trage
   sie in `SCORE_URL` ein, bumpe `version.js`, pushe und prüfe live.

## Offene Punkte (nach Freigabe)

- Keine – bis auf die vom Nutzer gelieferte `/exec`-URL.
