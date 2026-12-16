/**
 * Sudokumay – Bestenliste (Google Apps Script)
 *
 * Einrichtung:
 *   1. Neues Google Sheet anlegen (Name beliebig, z. B. "Sudokumay Bestenliste").
 *   2. Erweiterungen > Apps Script öffnen.
 *   3. Diesen Code in die Datei Code.gs einfügen (Inhalt ersetzen) und speichern.
 *   4. Oben rechts "Deploy" > "Neue Bereitstellung" (bzw. "Bereitstellungen verwalten").
 *      Typ "Web-App", Ausführen als "Ich", Zugriff "Jeder".
 *   5. Die angezeigte URL (endet auf /exec) kopieren und im Spiel als SCORE_URL
 *      eintragen.
 *
 * Verwaltung direkt im Tabellenblatt "Scores":
 *   - Zeile löschen             = Eintrag ist weg
 *   - Spalte "gesperrt" = TRUE  = Eintrag wird nicht mehr angezeigt (bleibt aber)
 *
 * Spalten: id | zeitpunkt | variante | name | zeit_s | fehler | hinweise | gesperrt
 */

var SHEET_NAME = 'Scores';
var HEADER = ['id', 'zeitpunkt', 'variante', 'name', 'zeit_s', 'fehler', 'hinweise', 'gesperrt'];
var VARIANTS = ['sehrleicht', 'leicht', 'mittel', 'schwer', 'extrem'];

// Diese Namen werden automatisch gesperrt (Spalte "gesperrt" = TRUE).
var BLOCKED = ['SEX', 'ARS', 'NAZ', 'KKK', 'FCK', 'WTF'];

var MIN_SEC = 10;
var MAX_SEC = 21600;
var MAX_MISTAKES = 99;
var MAX_HINTS = 99;
var CACHE_TTL = 30;

var ID_RE = /^[a-z0-9]{4,40}$/;
var NAME_RE = /^[A-Za-zÄÖÜäöüß0-9 _-]{2,12}$/;

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADER);
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@'); // id als Text
    sh.getRange('D:D').setNumberFormat('@'); // Name als Text
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function normalizeName_(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function cacheKey_(v) {
  return 'board:' + v;
}

function readBoard_(v) {
  var rows = sheet_().getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[2]) !== v) continue;
    if (String(r[7]).toUpperCase() === 'TRUE') continue;
    list.push({
      id: String(r[0]),
      n: String(r[3]),
      t: Number(r[4]),
      m: Number(r[5]),
      h: Number(r[6]),
      row: i
    });
  }
  list.sort(function (a, b) {
    return (a.t - b.t) || (a.m - b.m) || (a.row - b.row);
  });
  return list.slice(0, 10).map(function (e) {
    return { id: e.id, n: e.n, t: e.t, m: e.m, h: e.h };
  });
}

// Rang = 1 + Anzahl aktiver Einträge derselben Variante mit kleinerer Zeit.
function rankFor_(rows, v, t) {
  var rank = 1;
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[2]) !== v) continue;
    if (String(r[7]).toUpperCase() === 'TRUE') continue;
    if (Number(r[4]) < t) rank++;
  }
  return rank;
}

// Bestenliste abrufen:  ...?op=board&v=mittel
function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    var v = String(p.v || '');
    if (String(p.op || '') !== 'board' || VARIANTS.indexOf(v) < 0) {
      return json_({ ok: false, error: 'bad request' });
    }
    var cache = CacheService.getScriptCache();
    var key = cacheKey_(v);
    var hit = cache.get(key);
    if (hit) return json_({ ok: true, list: JSON.parse(hit) });
    var list = readBoard_(v);
    cache.put(key, JSON.stringify(list), CACHE_TTL);
    return json_({ ok: true, list: list });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

// Ergebnis speichern (JSON im Body): { id, v, n, t, m, h }
function doPost(e) {
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    var d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var v = String(d.v || '');
    var id = String(d.id || '');
    var n = normalizeName_(d.n);
    var t = Number(d.t);
    var m = Number(d.m);
    var h = Number(d.h);

    if (VARIANTS.indexOf(v) < 0 || !ID_RE.test(id) || !NAME_RE.test(n) ||
        !Number.isInteger(t) || t < MIN_SEC || t > MAX_SEC ||
        !Number.isInteger(m) || m < 0 || m > MAX_MISTAKES ||
        !Number.isInteger(h) || h < 0 || h > MAX_HINTS) {
      return json_({ ok: false, error: 'invalid data' });
    }

    lock.waitLock(10000);
    locked = true;

    var sh = sheet_();
    var rows = sh.getDataRange().getValues();

    // Idempotenz: gleiche Spiel-ID wird nicht zweimal gespeichert.
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === id) {
        var storedV = String(rows[i][2]);
        var storedT = Number(rows[i][4]);
        return json_({ ok: true, duplicate: true, rank: rankFor_(rows, storedV, storedT) });
      }
    }

    var rank = rankFor_(rows, v, t);
    var blocked = BLOCKED.indexOf(n.toUpperCase()) >= 0;
    sh.appendRow([id, new Date(), v, n, t, m, h, blocked ? 'TRUE' : '']);
    CacheService.getScriptCache().remove(cacheKey_(v));
    return json_({ ok: true, rank: rank });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    if (locked) {
      try { lock.releaseLock(); } catch (x) {}
    }
  }
}
