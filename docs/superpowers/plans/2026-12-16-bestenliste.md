# Bestenliste (High Scores) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eine gemeinsame Top-10-Bestenliste je klassischer Sudoku-Variante auf Basis von Google Apps Script + Google Sheet, mit lokalen Bestzeiten und strikt asynchroner, offlinefähiger Client-Anbindung.

**Architecture:** `apps-script/Code.gs` (Web-App mit `doGet`/`doPost`, Sheet „Scores“, LockService, 30-s-Script-Cache) ist das Backend. Der Client bleibt in der einen Datei `sudoku.html`: Konstanten und Helfer für lokale Bestzeiten (`sudoku.bests.v1`), Warteschlange (`sudoku.pending.v1`), Board-Cache (`sudoku.scores.v1`), ein `fetch`-Wrapper mit `AbortController`-Timeout, optimistisches Eintragen und ein Bestenliste-Overlay. Kein UI-Pfad wartet auf Netzwerk.

**Tech Stack:** Vanilla JS/HTML/CSS in einer Datei, Google Apps Script (V8), Node 22 (`node:test`) für Backend-Tests, Playwright (`playwright-core` + lokales Chrome unter `C:/Users/denni/AppData/Local/Temp/pw`) für Browser-Tests, GitHub Pages + Service Worker für die Auslieferung.

**Spec:** `docs/superpowers/specs/2026-12-16-bestenliste-design.md`

## Global Constraints

- Client bleibt eine Datei: `sudoku.html` (kein neues Client-JS, keine Bibliotheken).
- **Nie warten – echt asynchron:** Kein `fetch`/`await` blockiert Start, Rendern, Timer, Eingabe, Sieg-Overlay, Bestenliste oder Dialoge. Netzaufrufe nur starten, Ergebnis ändert nachträglich Daten/Text. Kein netzbezogener Spinner, kein `aria-busy` für Netz, keine Buttons, die auf Antwort warten.
- Timeouts nur für Hintergrundanfragen: `GET_TIMEOUT_MS = 6000`, `POST_TIMEOUT_MS = 8000`, immer per `AbortController`.
- Eintragen ist optimistisch: Klick schreibt sofort in `sudoku.pending.v1` und zeigt „Wird im Hintergrund gesendet …“.
- Nur klassische Varianten: `SCORE_VARIANTS = ['sehrleicht','leicht','mittel','schwer','extrem']`. Kinder (`kind4`, `kind6`) haben keine Bestenliste, keinen Button, keinen Eintrag.
- Grenzen (Client und Server identisch): `id` `/^[a-z0-9]{4,40}$/`; Name getrimmt, Mehrfach-Leerzeichen → eins, `/^[A-Za-zÄÖÜäöüß0-9 _-]{2,12}$/`; `t` ganzzahlig 10…21600 s; `m`, `h` ganzzahlig 0…99.
- Sortierung Top 10: `t` aufsteigend, dann `m` aufsteigend, dann älterer Eintrag (kleinerer Zeilenindex). `gesperrt = TRUE` wird nie angezeigt.
- Apps Script antwortet immer HTTP 200 mit JSON: `{ok:true,...}` oder `{ok:false,error:"…"}`.
- localStorage-Schlüssel: bestehend `sudoku.v1`, `sudoku.theme`; neu `sudoku.bests.v1`, `sudoku.pending.v1`, `sudoku.name`, `sudoku.scores.v1`.
- `SCORE_URL` ist eine Konstante oben im Skript: `var SCORE_URL = '';` — leer = rein lokal, keine Netzaufrufe.
- Neue UI nutzt ausschließlich bestehende CSS-Tokens (`--panel`, `--text`, `--muted`, `--line`, `--accent-solid`, `--error`, …), Textkontrast ≥ 4.5:1 in allen 7 Themes.
- Deutsche UI-Texte; `announce()` für Screenreader-Ansagen; Fokusfalle/Escape des Overlays bleiben funktionsfähig.
- Bei Veröffentlichung `version.js` auf `1.1.0` erhöhen (Service-Worker-Cache).
- Playwright-Tests liegen außerhalb des Repos in `C:/Users/denni/AppData/Local/Temp/pw/` (dort sind `playwright-core` und Chrome installiert); `tests/code-gs.test.js` liegt im Repo.

## Review Focus

1. **Netz hängt stumm** (Route antwortet nie, `navigator.onLine` bleibt `true`): Bedienung, Sieg-Overlay, Bestenliste, Variante wechseln, Neues Spiel müssen sofort reagieren; GET/POST brechen nach 6 s/8 s ab; kein Spinner bleibt stehen.
2. **Verspätete Antwort nach Kontextwechsel**: Antwort auf Variante A oder Spiel A trifft ein, während Bestenliste auf Variante B steht bzw. ein neues Spiel läuft — sie darf weder Tabelle noch Zustand des neuen Spiels verändern.
3. **Doppelklick/Enter/Retry**: Mehrfaches Auslösen von „Eintragen“, gleichzeitiges Flush durch Start/`online`/Bestenliste-Öffnen oder verlorene Antwort (Timeout nach erfolgreichem Speichern) darf keine doppelten POSTs/Zeilen erzeugen.
4. **Kaputte/alte localStorage-Daten**: ungültiges JSON, alte Spielstände ohne `scoreId`, falsche Typen in `bests`/`pending`/`scores` dürfen das Spiel nicht am Start hindern.
5. **Namenseingabe**: Umlaute/Leerzeichen/2–12 Zeichen, ungültige Eingabe (1 Zeichen, Sonderzeichen, >12), Enter im Feld (darf keine Zelle setzen) und Escape/Tab-Fokusfalle im Overlay.

---

### Task 1: Apps Script Backend mit Node-Tests

**Files:**
- Create: `apps-script/Code.gs`
- Create: `tests/code-gs.test.js`

**Interfaces:**
- Produces (globale Funktionen in `Code.gs`, wie von Apps Script erwartet):
  - `doGet(e)` mit `e.parameter = {op:'board', v:<variante>}` → `{ok:true, list:[{id, n, t, m, h}]}` (max. 10) oder `{ok:false, error}`.
  - `doPost(e)` mit `e.postData.contents` = JSON `{id, v, n, t, m, h}` → `{ok:true, rank}` | `{ok:true, duplicate:true, rank}` | `{ok:false, error}`.
  - Helfer: `sheet_()`, `json_(obj)`, `normalizeName_(s)`, `cacheKey_(v)`, `readBoard_(v)`, `rankFor_(rows, v, t)`.
  - Konstanten: `SHEET_NAME='Scores'`, `HEADER=['id','zeitpunkt','variante','name','zeit_s','fehler','hinweise','gesperrt']`, `VARIANTS=['sehrleicht','leicht','mittel','schwer','extrem']`, `BLOCKED` (Liste wie Kakoomay: `SEX, ARS, NAZ, KKK, FCK, WTF`), `MIN_SEC=10`, `MAX_SEC=21600`, `CACHE_TTL=30`, `ID_RE`, `NAME_RE`.
- Test-Stubs: `tests/code-gs.test.js` lädt `apps-script/Code.gs` per `vm.runInNewContext` mit Stubs für `SpreadsheetApp`, `ContentService`, `LockService`, `CacheService` (Sheet als 2D-Array; `json_` liefert Objekt mit `text`; Cache als Map; `waitLock`/`releaseLock` zählen Aufrufe).

- [ ] **Step 1: Failing-Tests schreiben** in `tests/code-gs.test.js` (`node:test`, `assert`)

Fälle (jeweils eigener `test(...)`):
```js
// doGet
'doGet lehnt fehlende/falsche Parameter ab'        // op fehlt, v='kind4' → {ok:false}
'doGet liefert Top 10 sortiert nach Zeit, Fehlern, Zeile und überspringt gesperrt/fremde Varianten'
'doGet nutzt den Script-Cache'                     // zweiter Aufruf: getValues-Zähler steigt nicht
// doPost
'doPost speichert gültigen Eintrag, leert den Cache und liefert Rang 1 + Anzahl kleinerer Zeiten'
'doPost ist idempotent bei gleicher id'            // {ok:true, duplicate:true, rank}, kein appendRow
'doPost speichert gesperrten Namen mit gesperrt=TRUE'
'doPost normalisiert Leerzeichen und akzeptiert Umlaute' // '  Jürgen   Maier ' → 'Jürgen Maier'
'doPost lehnt ungültige Daten ab'                  // kind4, id zu kurz/Zeichen, Name 1/13 Zeichen/Sonderzeichen,
                                                   // t=9, t=21601, t=12.5, m=-1, m=100, h=100 → ok:false, kein appendRow
'doPost gibt den Lock auch bei Fehler frei'
```

- [ ] **Step 2: Test laufen lassen und Fehler bestätigen**

Run: `cd C:/Users/denni/orca/workspaces/SudokuMay/naga && node --test tests/code-gs.test.js`
Expected: FAIL (`ENOENT apps-script/Code.gs` bzw. `doGet is not a function`).

- [ ] **Step 3: `apps-script/Code.gs` implementieren**

Kopfkommentar mit Einrichtung (Google Sheet anlegen → Erweiterungen → Apps Script → `Code.gs` einfügen → Deploy → Web App → Ausführen als „Ich“, Zugriff „Jeder“ → `/exec`-URL kopieren).
- `sheet_()`: Blatt `Scores` holen/erstellen, Kopfzeile, `setFrozenRows(1)`, Spalten `A:A` und `D:D` als Text (`setNumberFormat("@")`).
- `json_(obj)`: `ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON)`.
- `readBoard_(v)`: Daten lesen, aktive Zeilen mit `r[2] === v` und `String(r[7]).toUpperCase() !== 'TRUE'`, sortieren `(t asc, m asc, row asc)`, Top 10 als `{id:String(r[0]), n:String(r[3]), t:Number(r[4]), m:Number(r[5]), h:Number(r[6])}`.
- `rankFor_(rows, v, t)`: `1 +` Anzahl aktiver Zeilen mit `variante === v` und `Number(zeit_s) < t`.
- `doGet`: validieren → Cache `board:<v>` (30 s) prüfen → sonst `readBoard_`, cachen, Antwort.
- `doPost`: JSON parsen, Validierung gegen alle Global Constraints, `LockService.getScriptLock().waitLock(10000)` (erst nach Validierung), Duplikatprüfung `id` in Spalte A (bei Duplikat Rang aus gespeicherter Zeit), `appendRow([id, new Date(), v, n, t, m, h, blocked ? 'TRUE' : ''])`, Cache `board:<v>` entfernen, Rang inklusive neuem Eintrag (nur Zeiten `< t` zählen), Antwort; `finally` Lock freigeben.

- [ ] **Step 4: Tests grün laufen lassen**

Run: `node --test tests/code-gs.test.js`
Expected: PASS, alle Fälle grün.

- [ ] **Step 5: Commit**

```bash
git add apps-script/Code.gs tests/code-gs.test.js
git commit -m "feat: Apps-Script-Backend für Bestenliste mit Tests"
```

---

### Task 2: Client-Grundlagen – Overlay-Inhalt, lokale Bestzeiten, Score-Zustand

**Files:**
- Modify: `sudoku.html`
- Test (temp): `C:/Users/denni/AppData/Local/Temp/pw/test-local-bests.js`

**Interfaces:**
- Produces:
  - Markup im `.overlay-card`: `<div id="ov-body"></div>` zwischen `#ov-text` und `#ov-actions`.
  - `showOverlay(title, text, buttons, loading, bodyEl, wide)` – `bodyEl` optionales DOM-Element, wird in `#ov-body` gehängt; `wide` toggelt Klasse `wide` auf `.overlay-card`; `hideOverlay()` leert `#ov-body` und entfernt `wide`.
  - Fokusfalle (`overlay.addEventListener('keydown', Tab)`) erfasst alle fokussierbaren Elemente in `.overlay-card` (`button, input, select, [href], [tabindex]:not([tabindex="-1"])`, sichtbar/nicht disabled); initialer Fokus: erster Button in `ovActions`, sonst erstes fokussierbares Element in `ovBody`, sonst Overlay.
  - Konstanten: `SCORE_VARIANTS = ['sehrleicht','leicht','mittel','schwer','extrem']`, `BESTS_KEY = 'sudoku.bests.v1'`.
  - `isClassicVariant(key) -> boolean`.
  - `loadBests() -> Object`, `saveBests(obj)`, `bestOf(variant) -> {t,m,h,date}|null`, `recordBest(variant, t, m, h) -> {best, improved}`.
  - `newScoreId() -> string` (16 Zeichen `[a-z0-9]`, `crypto.getRandomValues` mit Fallback).
  - `hintsUsed() -> number` (Anzahl `true` in `state.hints`).
  - `blankState(...)` zusätzlich: `scoreId: newScoreId()`, `scoreName: null`, `scoreRank: null`; `save()`/`load()` persistieren diese Felder (alte Saves: fehlende/ungültige `scoreId` → neu erzeugen, `scoreName` nur String oder `null`, `scoreRank` nur Zahl oder `null`).
  - `showWinOverlay()` – einheitlich aus `checkWin()` und `init()` (geladener `state.done`): Kinder wie bisher; klassisch: Text `'Zeit: … · <Label>' + Fehler/fehlerfrei + ' · Bestzeit: mm:ss'`, ruft vorher `recordBest(state.variant, state.seconds, state.mistakes, hintsUsed())`.

- [ ] **Step 1: Failing-Browser-Test schreiben** (`test-local-bests.js`, eigener Mini-HTTP-Server auf Port 8124, der `sudoku.html` unverändert ausliefert; Hilfsfunktion `solve(page)` liest `localStorage['sudoku.v1']`, klickt für jede leere Zelle `.cell[data-i="i"]` und danach den Pad-Button mit passender `.num`-Zahl; Variante `sehrleicht` per `#variant` + Bestätigungsdialog „Neues Spiel starten“)

Prüfungen:
- Sieg-Overlay zeigt `Gelöst!`, Text enthält `Bestzeit:`, `localStorage['sudoku.bests.v1']` enthält Eintrag für `sehrleicht` mit `t`/`m`/`h`.
- Vorher `t = 1` in `sudoku.bests.v1` setzen → nach Sieg bleibt `t = 1` (kein Überschreiben durch langsamere Zeit); bei besserer Zeit wird ersetzt.
- Reload nach Sieg → Overlay erscheint erneut mit `Bestzeit:` (aus `showWinOverlay`), kein Fehler.
- Kaputtes JSON in `sudoku.bests.v1` und `sudoku.v1` → App startet trotzdem (Board 81 Zellen, keine Page-Errors).
- Kind-Variante `kind4`: Sieg-Overlay unverändert (kein `Bestzeit:`, kein Bestenlisten-Bereich).
- Overlay mit `bodyEl` (temporär über Bestenliste später; hier: Tab-Falle erreicht Input in `#ov-body` und springt zyklisch).

- [ ] **Step 2: Test laufen lassen** → FAIL (kein `Bestzeit:`/keine Helfer).
- [ ] **Step 3: Implementieren** in `sudoku.html` (Markup, CSS `.overlay-card.wide`, `#ov-body`, Helfer, State-Felder, `showWinOverlay`, Fokusfalle). CSS nur mit Tokens; `.input`-Klasse definieren (Padding/Border/Radius analog `.select`, `font-size:.95rem`, `color:var(--text)`, `background:var(--panel)`, `border:1px solid var(--line)`).
- [ ] **Step 4: Test laufen lassen** → PASS. Zusätzlich Syntaxcheck: `awk '/<script>/{f=1;next}/<\/script>/{f=0}f' sudoku.html > /tmp/sudoku-check.js && node --check /tmp/sudoku-check.js`.
- [ ] **Step 5: Commit** `feat: lokale Bestzeiten und erweiterbares Sieg-Overlay`

---

### Task 3: Netzwerk-Schicht, optimistisches Eintragen und Warteschlange

**Files:**
- Modify: `sudoku.html`
- Test (temp): `C:/Users/denni/AppData/Local/Temp/pw/test-score-async.js` (Server wie Task 2, ersetzt beim Ausliefern `var SCORE_URL = '';` durch `var SCORE_URL = 'https://scores.test/exec';`)

**Interfaces:**
- Produces:
  - `var SCORE_URL = '';` (oben bei `STORAGE_KEY`), `GET_TIMEOUT_MS = 6000`, `POST_TIMEOUT_MS = 8000`, `PENDING_KEY = 'sudoku.pending.v1'`, `NAME_KEY = 'sudoku.name'`.
  - `fetchJson(url, opts, timeoutMs) -> Promise<object>`: `AbortController`, Timer `setTimeout(abort, timeoutMs)` in **beiden** Pfaden (`then`/`catch`) löschen, `opts.cache = 'no-store'` ergänzen, JSON parsen, bei `!r.ok` oder Abbruch rejecten.
  - `getBoard(variant) -> Promise<list>`: `GET SCORE_URL + '?op=board&v=' + encodeURIComponent(variant)`, Timeout `GET_TIMEOUT_MS`; prüft `res.ok`.
  - `postScore(entry) -> Promise<res>`: `POST SCORE_URL`, Header `Content-Type: text/plain;charset=utf-8`, Body `JSON.stringify(entry)`, Timeout `POST_TIMEOUT_MS`.
  - `loadPending() -> Array`, `savePending(list)`, `addPending(entry)` (dedupliziert nach `id`), `removePending(id)`, `pendingCount() -> number`.
  - `flushPending()` – gibt sofort `undefined` zurück; Guard `flushing`; nimmt `loadPending()[0]`, sendet sequenziell; bei `ok`/`duplicate`: `removePending(id)`, `onScoreConfirmed(entry, res.rank)`, nächster Eintrag; bei Fehler: `flushing = false` (kein Retry-Sturm).
  - `onScoreConfirmed(entry, rank)`: wenn `state && state.scoreId === entry.id`: `state.scoreName = entry.n; state.scoreRank = rank; save();` Status-Element `#win-score-status` aktualisieren; `announce('In Bestenliste eingetragen: Platz ' + rank + ' · ' + entry.n)`.
  - `normalizeName(s)` (trim + Mehrfach-Leerzeichen), `isValidName(n)` (Regex aus Global Constraints), `submitScore(rawName)` synchron (siehe unten).
  - `renderWinScoreSection()` – baut Inhalt für `#win-score-body` im Sieg-Overlay:
    - `SCORE_URL === ''`: nur Text „Bestenliste ist nicht eingerichtet – Bestzeit nur auf diesem Gerät.“
    - `state.scoreRank != null`: `<p id="win-score-status">Platz X · Name</p>`
    - `state.scoreName != null`: `<p id="win-score-status">Wird im Hintergrund gesendet …</p>`
    - sonst Formular (`<form>`): Label „Name für die Bestenliste (2–12 Zeichen)“, `<input class="input" id="score-name" maxlength="12" autocomplete="nickname" value="<zuletzt gespeicherter Name>">`, Submit-Button „In Bestenliste eintragen“, Meldung `<p id="score-msg" role="alert">`.
    - Formular-Submit: `e.preventDefault(); submitScore(input.value);` — Ansage der Fehlermeldung über `announce()`.
  - `submitScore(rawName)`: Name normalisieren/validieren; ungültig → `#score-msg` Text „Bitte 2–12 Zeichen (Buchstaben, Zahlen, Leerzeichen, - _).“ + Fokus auf Input, return. Gültig: `NAME_KEY` speichern, `state.scoreName = n`, `state.scoreRank = null`, `addPending({id: state.scoreId, v: state.variant, n: n, t: state.seconds, m: state.mistakes, h: hintsUsed()})`, `save()`, `renderWinScoreSection()`, `announce('Ergebnis vorgemerkt')`, `flushPending()` (nicht awaiten).
  - `init()`: nach dem Laden/Start `flushPending()` aufrufen; `window.addEventListener('online', flushPending)`.
  - Sieg-Overlay-Buttons klassisch: `Bestenliste` (ruft `openLeaderboard(state.variant)` – Funktion kommt in Task 4, bis dahin Platzhalter `function openLeaderboard(){}`) und `Neues Spiel` (primär).

- [ ] **Step 1: Failing-Browser-Tests schreiben** (`test-score-async.js`)

Mit `page.route('https://scores.test/exec*', handler)`:
- **Optimistisch:** Sieg → Formular sichtbar; `Oma` eingeben, Enter → **vor** Antwort: `#win-score-status` = „Wird im Hintergrund gesendet …“, kein Input mehr, `sudoku.pending.v1` enthält `{id, v:'sehrleicht', n:'Oma', t, m, h}`, `sudoku.name` = `Oma`; danach Route mit `{ok:true, rank:2}` beantworten → Status „Platz 2 · Oma“, pending leer. Messung: zwischen Klick und Statuswechsel < 100 ms (auch wenn Route erst nach 3 s antwortet).
- **Kein Tastatur-Leak:** Während Fokus im Namensfeld, Taste `5` tippen → Zelle/Grid unverändert.
- **Ungültiger Name:** `A` oder `Oma!` → Fehlermeldung, kein POST, kein pending-Eintrag, Fokus im Input.
- **POST scheitert:** Route bricht ab → pending bleibt, Status bleibt „Wird im Hintergrund gesendet …“; Reload mit Route `{ok:true, rank:1}` → automatischer Flush genau ein POST, pending leer, Sieg-Overlay (geladener `done`-Zustand) zeigt „Platz 1 · Oma“.
- **Verlorene Antwort/Retry idempotent:** erster POST hängt bis nach 8 s (Abort), zweiter Aufruf (online-Event/Reload) liefert `{ok:true, duplicate:true, rank:3}` → pending leer, „Platz 3 · Oma“, insgesamt 2 POSTs, keine Doppel.
- **Stumm hängendes Netz:** Route antwortet nie; Sieg-Overlay erscheint sofort, Eintragen sofort fertig, „Neues Spiel“ startet sofort (Board nach < 2 s da), Zelle setzen funktioniert; nach ~8 s ist der POST abgebrochen (`requestfailed`/pending bleibt), kein Spinner im Overlay.
- **`SCORE_URL` leer:** keine Netzwerkanfragen (`page.on('request')`), kein Namensfeld, Hinweistext „nicht eingerichtet“.
- **Kaputtes `sudoku.pending.v1`:** App startet, keine Page-Errors.
- **Verspätete Bestätigung für altes Spiel:** Eintragen klicken, sofort „Neues Spiel“ starten, dann die alte POST-Antwort mit `rank:2` beantworten → der Zustand des neuen Spiels bleibt unverändert (`scoreRank` nicht gesetzt, kein Text im neuen Overlay), die Ansage unterbleibt bzw. bezieht sich nicht auf das neue Spiel.
- **Doppel-auslösen:** Enter zweimal schnell im Namensfeld bzw. zweimal `submitScore`-Pfad → genau ein pending-Eintrag, genau ein POST; zwei gleichzeitige `flushPending()`-Aufrufe (Start + `online`-Event) senden den Eintrag nur einmal.

- [ ] **Step 2: Tests laufen lassen** → FAIL.
- [ ] **Step 3: Implementieren** in `sudoku.html` gemäß Interfaces; `#ov-body`/`renderWinScoreSection` in `showWinOverlay` einhängen (`bodyEl` = Container mit `id="win-score-body"`).
- [ ] **Step 4: Tests laufen lassen** → PASS; Syntaxcheck wie Task 2.
- [ ] **Step 5: Commit** `feat: asynchrones Eintragen mit Offline-Warteschlange`

---

### Task 4: Bestenliste-Ansicht, Cache, Toolbar-Button, Barrierefreiheit

**Files:**
- Modify: `sudoku.html`
- Test (temp): `C:/Users/denni/AppData/Local/Temp/pw/test-leaderboard.js`

**Interfaces:**
- Produces:
  - Markup Toolbar: `<button class="btn" id="btn-bests"><span class="ico" aria-hidden="true">🏆</span><span class="label">Bestenliste</span></button>`; Referenz `bestsBtn`; in `applyVariantUI`: `bestsBtn.hidden = !!variant.kid;`.
  - `SCORES_KEY = 'sudoku.scores.v1'`; `loadScoreCache() -> Object`, `saveScoreCache(obj)`, `cachedBoard(variant) -> {list, at}|null` (ungültige Inhalte ignorieren).
  - `openLeaderboard(variantKey)`: Variante = gültige klassische aus Argument, sonst `state.variant` falls klassisch, sonst `'mittel'`; merkt `leaderboardVariant`; baut Body synchron (und ruft am Ende `flushPending()` auf, ohne zu warten):
    - `<select class="select" id="bests-variant" aria-label="Variante">` mit 5 Optionen,
    - persönliche Bestzeit `Deine Bestzeit (dieses Gerät): mm:ss` bzw. `Noch keine Bestzeit auf diesem Gerät.`,
    - `<table class="bests-table">` mit `<caption class="sr-only">Bestenliste <Label></caption>`, Kopf `Platz | Name | Zeit | Fehler`, Zeilen aus Cache (sonst leer),
    - `<p id="bests-pending" class="bests-note">` (nur wenn `pendingCount() > 0`: „N Ergebnis(se) warten auf das Senden“),
    - `<p id="bests-status" class="bests-note" role="status">`.
    Aufruf `showOverlay('Bestenliste', '', [{label:'Schließen', primary:true, onClick: hideOverlay}], false, body, true)`. Change-Handler des Selects: `leaderboardVariant = value; paintLeaderboard(); refreshSelectedBoard();`.
  - `paintLeaderboard()` – zeichnet Tabelle/Leertext („Noch keine Einträge – sei der Erste!“), persönliche Bestzeit, pending-Zeile synchron aus Cache/lokalem Stand; ersetzt nur diese Bereiche (Fokus auf Select bleibt).
  - `refreshSelectedBoard()` – wenn `!SCORE_URL`: Status „Bestenliste ist nicht eingerichtet – nur lokale Bestzeiten.“; sonst Status „wird aktualisiert …“ und `getBoard(leaderboardVariant)`: Erfolg → `cachedBoard`-Update + `saveScoreCache`, wenn Bestenliste noch offen und `leaderboardVariant` unverändert → `paintLeaderboard()` + Status „Stand: aktuell“ (oder leer); Fehler → Status „Keine Verbindung – nur lokale Bestzeiten.“ (Cache-Tabelle bleibt stehen). Verspätete Antworten für andere Varianten nur in den Cache schreiben, nie in die sichtbare Tabelle.
  - `leaderboardOpen`-Flag (in `hideOverlay` zurücksetzen bzw. beim Öffnen setzen), damit `onScoreConfirmed` bei offener Bestenliste `refreshSelectedBoard()` (ohne Warten) anstoßen und `paintLeaderboard()`/pending-Zeile aktualisieren kann.
  - `openLeaderboard` ersetzt den Platzhalter aus Task 3; Toolbar-Button öffnet mit `state.variant` (bzw. `'mittel'`, wenn Kinder-Variante aktiv – Button ist dort ausgeblendet).
  - CSS: `.bests` Layout, `.bests-table` (Breite 100 %, `border-collapse: collapse`, `font-size:.85rem`, `font-variant-numeric: tabular-nums`, Zeilentrenner `var(--line)`, Kopf `var(--muted)`, Namen `overflow-wrap:anywhere`), `.bests-note` (`font-size:.8rem`, `color:var(--muted)`, `margin:8px 0 0`), `.win-score` Abstände, `.input:focus-visible` mit `outline: 2px solid var(--accent-solid); outline-offset: 2px`.

- [ ] **Step 1: Failing-Browser-Tests schreiben** (`test-leaderboard.js`, Mock wie Task 3)
  - „🏆 Bestenliste“-Button öffnet Overlay **sofort** (< 100 ms auch bei hängender GET-Route); Variante vorausgewählt = `sehrleicht`; lokale Bestzeit sichtbar; Tabelle zeigt Cache/Leertext.
  - Mock liefert 12 Einträge (eine Zeile `gesperrt` ist serverseitig schon gefiltert, Test prüft nur die 10 vom Server) → Tabelle 10 Zeilen, Spalten Platz/Name/Zeit/Fehler korrekt (`fmtTime`), `sudoku.scores.v1` enthält Liste.
  - GET hängt stumm → Overlay sofort nutzbar, nach ~6 s Status „Keine Verbindung – nur lokale Bestzeiten.“, kein Spinner; Schließen per Escape funktioniert, Fokus zurück auf `#btn-bests`.
  - GET scheitert, Cache vorhanden → gecachte Zeilen bleiben sichtbar + Offline-Status.
  - Variante im Select wechseln → sofort lokaler Stand der neuen Variante sichtbar, GET für neue Variante im Hintergrund; verspätete Antwort für alte Variante ändert sichtbare Tabelle nicht (Route mit 2 s Verzögerung + Wechsel zurück/weg).
  - Pending-Zeile: 1 Eintrag in `sudoku.pending.v1` → „1 Ergebnis wartet auf das Senden“; beim Öffnen der Bestenliste wird der Flush im Hintergrund angestoßen; nach Erfolg verschwindet die Zeile und die Tabelle wird nachgeladen.
  - Kinder-Variante `kind4`: `#btn-bests` hidden; kein Bestenlisten-Bereich im Sieg-Overlay.
  - `axe-core` (0 Violations, nach `suppressTransitions` ~450 ms warten) auf: Sieg-Overlay mit Namensfeld, Bestenliste mit Zeilen — jeweils in allen 7 Themes (`hell, dunkel, violett, ozean, wald, abendrot, mitternacht`), plus 320 px Breite und 200 % Zoom (kein horizontaler Overflow von `document.documentElement.scrollWidth > innerWidth`).
  - Kontrastgrenzen der neuen Elemente: alle Textpaare ≥ 4.5:1 (per `getComputedStyle` + Kontrastrechner im Test oder axe) in allen Themes/dunkel/hell.

- [ ] **Step 2: Tests laufen lassen** → FAIL.
- [ ] **Step 3: Implementieren** in `sudoku.html` (Markup, CSS, Logik, Einbindung in `onScoreConfirmed`, `applyVariantUI`, `hideOverlay`, Sieg-Overlay-Buttons).
- [ ] **Step 4: Tests laufen lassen** → PASS; Syntaxcheck; zusätzlich bestehende Regressionstests (`verify-features.js`, `verify-themes.js` im temp-Ordner, sofern lauffähig) und kurzer manueller Smoke (Neues Spiel, Variante, Theme).
- [ ] **Step 5: Commit** `feat: Bestenliste mit Cache, Offline-Status und Barrierefreiheit`

---

### Task 5: Scharfschalten und live prüfen (braucht die `/exec`-URL des Nutzers)

**Files:**
- Modify: `sudoku.html` (`SCORE_URL` einsetzen)
- Modify: `version.js` (`v: "1.1.0"`, `date` aktuelles Datum)

**Interfaces:**
- Consumes: vom Nutzer gelieferte Google-Apps-Script-Web-App-URL (`https://script.google.com/macros/s/…/exec`).
- Produces: deployte PWA mit aktiver Bestenliste; `version.js` `v: "1.1.0"`.

- [ ] **Step 1:** Nutzer legt Google Sheet an, fügt `apps-script/Code.gs` ein, deployt Web-App (Ausführen als „Ich“, Zugriff „Jeder“) und schickt die `/exec`-URL.
- [ ] **Step 2:** `SCORE_URL` in `sudoku.html` auf die URL setzen (Konstante bleibt an einer Stelle), `version.js` auf `1.1.0` erhöhen.
- [ ] **Step 3:** Syntaxcheck + `node --test tests/code-gs.test.js`; Browser-Test mit Mock erneut; Push auf `main`; Pages-Build abwarten (Poll auf `manifest.webmanifest`/Build-API).
- [ ] **Step 4:** Live-Smoke gegen `https://mayd1981.github.io/Sudokumay/sudoku.html`: `GET <exec>?op=board&v=mittel` liefert `{ok:true,list:[…]}`; im Browser Bestenliste öffnen → Status „Stand: aktuell“, keine Page-Errors; Service Worker Cache enthält `sudokumay-1.1.0`. Kein Test-POST in die echte Familienliste ohne Zustimmung des Nutzers.
- [ ] **Step 5: Commit** `chore: Bestenliste live mit Apps-Script-URL (Version 1.1.0)`
