'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE_PATH = path.join(__dirname, '..', 'apps-script', 'Code.gs');

class FakeSheet {
  constructor(rows) {
    this.rows = rows || [];
    this.frozenRows = 0;
    this.formats = [];
    this.getValuesCalls = 0;
    this.appendCalls = 0;
    this.failAppend = false;
  }
  getDataRange() {
    const self = this;
    return {
      getValues() {
        self.getValuesCalls++;
        return self.rows.map((r) => r.slice());
      }
    };
  }
  appendRow(row) {
    if (this.failAppend) throw new Error('append failed');
    this.appendCalls++;
    this.rows.push(row.slice());
  }
  setFrozenRows(n) { this.frozenRows = n; }
  getRange(a1) {
    const self = this;
    return {
      setNumberFormat(fmt) { self.formats.push([a1, fmt]); }
    };
  }
}

function setup(opts) {
  opts = opts || {};
  const state = {
    sheet: new FakeSheet(opts.rows || []),
    created: !!(opts.rows && opts.rows.length),
    lock: { waits: 0, releases: 0, waitLockArgs: [] },
    cache: new Map(),
    cacheGets: 0
  };
  if (state.created) {
    // Kopfzeile gilt als bereits vorhanden
    state.sheet.rows = opts.rows.map((r) => r.slice());
  }

  const spreadSheet = {
    getSheetByName(name) {
      if (name !== 'Scores') return null;
      return state.created ? state.sheet : null;
    },
    insertSheet(name) {
      if (name !== 'Scores') throw new Error('unexpected sheet ' + name);
      state.created = true;
      return state.sheet;
    }
  };

  const sandbox = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadSheet },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(text) {
        return {
          text,
          mimeType: null,
          setMimeType(m) { this.mimeType = m; return this; }
        };
      }
    },
    LockService: {
      getScriptLock() {
        return {
          waitLock(ms) { state.lock.waits++; state.lock.waitLockArgs.push(ms); },
          releaseLock() { state.lock.releases++; }
        };
      }
    },
    CacheService: {
      getScriptCache() {
        return {
          get(k) { state.cacheGets++; const v = state.cache.get(k); return v === undefined ? null : v; },
          put(k, v, ttl) { state.cache.set(k, v); state.cache.putTtl = ttl; },
          remove(k) { state.cache.delete(k); }
        };
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(CODE_PATH, 'utf8'), sandbox);

  return { sandbox, sheet: state.sheet, lock: state.lock, cache: state.cache, state };
}

function parse(res) {
  assert.ok(res && typeof res.text === 'string', 'Antwort muss Text sein');
  assert.equal(res.mimeType, 'application/json');
  return JSON.parse(res.text);
}

function getBoard(sandbox, v) {
  return parse(sandbox.doGet({ parameter: { op: 'board', v } }));
}

function postScore(sandbox, payload) {
  return parse(sandbox.doPost({ postData: { contents: JSON.stringify(payload) } }));
}

function validEntry(overrides) {
  return Object.assign({ id: 'game0001', v: 'mittel', n: 'Oma', t: 100, m: 0, h: 0 }, overrides);
}

const HEADER = ['id', 'zeitpunkt', 'variante', 'name', 'zeit_s', 'fehler', 'hinweise', 'gesperrt'];

function row(id, v, n, t, m, h, gesperrt) {
  return [id, new Date(2026, 0, 1), v, n, t, m, h == null ? 0 : h, gesperrt || ''];
}

test('sheet_ legt Blatt Scores mit Kopfzeile und Textformaten an', () => {
  const { sandbox, sheet } = setup();
  const res = getBoard(sandbox, 'mittel');
  assert.deepEqual(res, { ok: true, list: [] });
  assert.deepEqual(Array.from(sheet.rows[0]), HEADER);
  assert.equal(sheet.frozenRows, 1);
  assert.deepEqual(sheet.formats, [['A:A', '@'], ['D:D', '@']]);
});

test('doGet lehnt fehlende/falsche Parameter ab', () => {
  const { sandbox, state } = setup();
  const calls = [
    {},
    { parameter: {} },
    { parameter: { op: 'board' } },
    { parameter: { op: 'board', v: 'kind4' } },
    { parameter: { op: 'board', v: 'foo' } },
    { parameter: { op: 'other', v: 'mittel' } }
  ];
  for (const e of calls) {
    const res = parse(sandbox.doGet(e));
    assert.equal(res.ok, false, 'ok muss false sein für ' + JSON.stringify(e));
    assert.equal(typeof res.error, 'string');
  }
  assert.equal(state.created, false, 'bei ungültiger Anfrage darf kein Sheet angelegt werden');
});

test('doGet liefert Top 10 sortiert nach Zeit, Fehlern, Zeile und überspringt gesperrt/fremde Varianten', () => {
  const rows = [
    HEADER,
    row('r0000001', 'mittel', 'Oma', 120, 0, 0),
    row('r0000002', 'mittel', 'Papa', 100, 1, 0),
    row('r0000003', 'mittel', 'Lena', 100, 0, 1),
    row('r0000004', 'mittel', 'Gesperrt1', 50, 0, 0, 'TRUE'),
    row('r0000005', 'mittel', 'Gesperrt2', 60, 0, 0, 'true'),
    row('r0000006', 'leicht', 'Anders', 10, 0, 0),
    row('r0000007', 'mittel', 'Alt1', 130, 0, 0),
    row('r0000008', 'mittel', 'Alt2', 130, 0, 0),
    row('r0000009', 'mittel', 'F1', 200, 0, 0),
    row('r0000010', 'mittel', 'F2', 201, 0, 0),
    row('r0000011', 'mittel', 'F3', 202, 0, 0),
    row('r0000012', 'mittel', 'F4', 203, 0, 0),
    row('r0000013', 'mittel', 'F5', 204, 0, 0),
    row('r0000014', 'mittel', 'F6', 205, 0, 0),
    row('r0000015', 'mittel', 'F7', 206, 0, 0)
  ];
  const { sandbox } = setup({ rows });
  const res = getBoard(sandbox, 'mittel');
  assert.equal(res.ok, true);
  assert.equal(res.list.length, 10);
  assert.deepEqual(res.list.map((e) => [e.n, e.t, e.m, e.h]), [
    ['Lena', 100, 0, 1],
    ['Papa', 100, 1, 0],
    ['Oma', 120, 0, 0],
    ['Alt1', 130, 0, 0],
    ['Alt2', 130, 0, 0],
    ['F1', 200, 0, 0],
    ['F2', 201, 0, 0],
    ['F3', 202, 0, 0],
    ['F4', 203, 0, 0],
    ['F5', 204, 0, 0]
  ]);
  assert.deepEqual(Object.keys(res.list[0]).sort(), ['h', 'id', 'm', 'n', 't']);
  assert.equal(res.list[0].id, 'r0000003');

  const leicht = getBoard(sandbox, 'leicht');
  assert.deepEqual(leicht.list, [{ id: 'r0000006', n: 'Anders', t: 10, m: 0, h: 0 }]);
});

test('doGet nutzt den Script-Cache', () => {
  const rows = [HEADER, row('r0000001', 'mittel', 'Oma', 120, 0, 0)];
  const { sandbox, sheet } = setup({ rows });
  const first = getBoard(sandbox, 'mittel');
  assert.equal(first.ok, true);
  assert.equal(sheet.getValuesCalls, 1);
  const second = getBoard(sandbox, 'mittel');
  assert.deepEqual(second, first);
  assert.equal(sheet.getValuesCalls, 1, 'zweiter Aufruf darf nicht erneut im Sheet lesen');
  const other = getBoard(sandbox, 'leicht');
  assert.deepEqual(other, { ok: true, list: [] });
  assert.equal(sheet.getValuesCalls, 2, 'andere Variante hat einen eigenen Cache-Schlüssel');
});

test('doPost speichert gültigen Eintrag, leert den Cache und liefert Rang 1 + Anzahl kleinerer Zeiten', () => {
  const rows = [
    HEADER,
    row('r0000001', 'mittel', 'Oma', 90, 0, 0),
    row('r0000002', 'mittel', 'Papa', 110, 0, 0),
    row('r0000003', 'mittel', 'Gesperrt', 50, 0, 0, 'TRUE'),
    row('r0000004', 'leicht', 'Anders', 60, 0, 0)
  ];
  const { sandbox, sheet, state } = setup({ rows });
  // Cache füllen
  const before = getBoard(sandbox, 'mittel');
  assert.equal(before.list.length, 2);
  const readsAfterGet = sheet.getValuesCalls;

  const res = postScore(sandbox, validEntry({ id: 'game0009', n: 'Lena', t: 100, m: 2, h: 1 }));
  assert.deepEqual(res, { ok: true, rank: 2 });
  assert.equal(sheet.rows.length, rows.length + 1);
  const appended = sheet.rows[sheet.rows.length - 1];
  assert.equal(appended[0], 'game0009');
  assert.equal(Object.prototype.toString.call(appended[1]), '[object Date]');
  assert.equal(appended[2], 'mittel');
  assert.equal(appended[3], 'Lena');
  assert.equal(appended[4], 100);
  assert.equal(appended[5], 2);
  assert.equal(appended[6], 1);
  assert.equal(appended[7], '');
  assert.equal(state.lock.waits, 1);
  assert.equal(state.lock.releases, 1);
  assert.equal(state.cache.putTtl, 30);

  // Der POST selbst liest das Sheet einmal (Duplikatprüfung); der nächste GET
  // muss wegen geleertem Cache ein weiteres Mal lesen und den Eintrag liefern.
  assert.equal(sheet.getValuesCalls, readsAfterGet + 1);
  const after = getBoard(sandbox, 'mittel');
  assert.equal(sheet.getValuesCalls, readsAfterGet + 2);
  assert.deepEqual(after.list.map((e) => e.n), ['Oma', 'Lena', 'Papa']);
});

test('doPost ist idempotent bei gleicher id', () => {
  const rows = [
    HEADER,
    row('game0001', 'mittel', 'Oma', 100, 1, 0),
    row('r0000002', 'mittel', 'Papa', 80, 0, 0)
  ];
  const { sandbox, sheet } = setup({ rows });
  const res = postScore(sandbox, validEntry({ id: 'game0001', n: 'Anders', t: 20 }));
  assert.deepEqual(res, { ok: true, duplicate: true, rank: 2 });
  assert.equal(sheet.appendCalls, 0);
  assert.equal(sheet.rows.length, rows.length);
});

test('doPost speichert gesperrten Namen mit gesperrt=TRUE und zeigt ihn nicht an', () => {
  const { sandbox, sheet } = setup();
  const res = postScore(sandbox, validEntry({ id: 'game0001', n: 'Sex' }));
  assert.deepEqual(res, { ok: true, rank: 1 });
  const appended = sheet.rows[sheet.rows.length - 1];
  assert.equal(appended[3], 'Sex');
  assert.equal(appended[7], 'TRUE');
  assert.deepEqual(getBoard(sandbox, 'mittel'), { ok: true, list: [] });
});

test('doPost normalisiert Leerzeichen und akzeptiert Umlaute', () => {
  const { sandbox, sheet } = setup();
  const res = postScore(sandbox, validEntry({ id: 'game0001', n: '  Jürgen   Maier ' }));
  assert.deepEqual(res, { ok: true, rank: 1 });
  const appended = sheet.rows[sheet.rows.length - 1];
  assert.equal(appended[3], 'Jürgen Maier');
  const board = getBoard(sandbox, 'mittel');
  assert.equal(board.list[0].n, 'Jürgen Maier');
});

test('doPost lehnt ungültige Daten ab', () => {
  const { sandbox, sheet, lock, state } = setup();
  const bad = [
    { v: 'kind4' },
    { v: 'foo' },
    { v: '' },
    { id: 'abc' },
    { id: 'ABC123' },
    { id: 'ab-cd' },
    { id: 'a'.repeat(41) },
    { n: 'A' },
    { n: 'A'.repeat(13) },
    { n: 'Oma!' },
    { n: '' },
    { n: 'Oma@Mail' },
    { t: 9 },
    { t: 21601 },
    { t: 12.5 },
    { t: undefined },
    { m: -1 },
    { m: 100 },
    { m: 2.5 },
    { h: -1 },
    { h: 100 },
    { h: 1.5 }
  ];
  for (const overrides of bad) {
    const payload = validEntry(overrides);
    if (payload.t === undefined) delete payload.t;
    const res = postScore(sandbox, payload);
    assert.equal(res.ok, false, 'muss abgelehnt werden: ' + JSON.stringify(overrides));
    assert.equal(typeof res.error, 'string');
  }
  assert.equal(sheet.appendCalls, 0);
  assert.equal(sheet.rows.length, 0);
  assert.equal(lock.waits, 0, 'Validierung muss vor dem Lock passieren');
  assert.equal(state.created, false);
});

test('doPost gibt den Lock auch bei Fehler frei', () => {
  const { sandbox, sheet, lock } = setup();
  sheet.failAppend = true;
  const res = postScore(sandbox, validEntry());
  assert.equal(res.ok, false);
  assert.equal(typeof res.error, 'string');
  assert.equal(lock.waits, 1);
  assert.equal(lock.releases, 1);
});
