'use strict';

// Prüft die Farbpaletten aller Themes (klassisch + Kinder) aus sudoku.html
// gegen die Kontrastziele: Text >= 4.5:1, Linien/UI >= 3:1,
// Zustandsflächen (Zeile/Spalte, gleiche Zahl, Auswahl) sichtbar >= 1.5:1.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'sudoku.html'), 'utf8');
const block = html.match(/var THEMES = \{[\s\S]*?\n  \};/);
assert.ok(block, 'THEMES-Block in sudoku.html gefunden');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(block[0] + '\nthis.THEMES = THEMES;', ctx);
const THEMES = ctx.THEMES;

function hex(c) {
  c = c.replace('#', '');
  if (c.length === 3) c = c.split('').map((x) => x + x).join('');
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
}
function lum(rgb) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}
function ratio(a, b) {
  const la = lum(hex(a)), lb = lum(hex(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const TEXT = 4.5, UI = 3.0, SURFACE = 1.5, PEER = 1.25;
const REQUIRED_TOKENS = [
  'bg', 'panel', 'text', 'muted', 'line', 'line-strong', 'accent', 'accent-solid',
  'accent-solid-hover', 'accent-soft', 'peer', 'same', 'error', 'error-soft',
  'given', 'user', 'hint', 'go-bg', 'go-fg'
];

const CHECKS = [
  // Zustandsflächen: Zeile/Spalte dezent (>=1.25), gleiche Zahl/Auswahl sichtbar (>=1.5)
  ['peer/panel', 'peer', 'panel', PEER],
  ['same/panel', 'same', 'panel', SURFACE],
  ['accent-soft/panel', 'accent-soft', 'panel', SURFACE],
  ['error-soft/panel', 'error-soft', 'panel', 1.25],
  // Linien / UI-Grenzen
  ['line/panel', 'line', 'panel', UI],
  ['line-strong/panel', 'line-strong', 'panel', UI],
  ['line/bg', 'line', 'bg', UI],
  ['line-strong/bg', 'line-strong', 'bg', UI],
  ['accent/panel', 'accent', 'panel', UI],
  ['accent/accent-soft', 'accent', 'accent-soft', UI],
  ['accent-solid/panel', 'accent-solid', 'panel', UI],
  ['error/panel', 'error', 'panel', UI],
  ['go-bg/panel', 'go-bg', 'panel', UI],
  // Texte auf Zellen und Flächen
  ['given/panel', 'given', 'panel', TEXT],
  ['given/peer', 'given', 'peer', TEXT],
  ['given/same', 'given', 'same', TEXT],
  ['given/accent-soft', 'given', 'accent-soft', TEXT],
  ['user/panel', 'user', 'panel', TEXT],
  ['user/peer', 'user', 'peer', TEXT],
  ['user/same', 'user', 'same', TEXT],
  ['user/accent-soft', 'user', 'accent-soft', TEXT],
  ['user/error-soft', 'user', 'error-soft', TEXT],
  ['hint/panel', 'hint', 'panel', TEXT],
  ['hint/peer', 'hint', 'peer', TEXT],
  ['hint/same', 'hint', 'same', TEXT],
  ['hint/accent-soft', 'hint', 'accent-soft', TEXT],
  ['error/error-soft', 'error', 'error-soft', TEXT],
  ['text/panel', 'text', 'panel', TEXT],
  ['text/peer', 'text', 'peer', TEXT],
  ['text/same', 'text', 'same', TEXT],
  ['text/accent-soft', 'text', 'accent-soft', TEXT],
  ['muted/panel', 'muted', 'panel', TEXT],
  ['muted/bg', 'muted', 'bg', TEXT],
  ['muted/peer', 'muted', 'peer', TEXT],
  ['muted/same', 'muted', 'same', TEXT],
  ['muted/accent-soft', 'muted', 'accent-soft', TEXT],
  ['accent/panel(text)', 'accent', 'panel', TEXT],
  // Grün markierter Auto-Fill-Knopf
  ['go-fg/go-bg', 'go-fg', 'go-bg', TEXT]
];

test('ALLE Themes haben dieselben Tokens', () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    for (const mode of ['classic', 'kid']) {
      const palette = theme[mode];
      assert.ok(palette, name + '/' + mode + ' fehlt');
      for (const token of REQUIRED_TOKENS) {
        assert.match(String(palette[token]), /^#[0-9a-fA-F]{6}$/, name + '/' + mode + ' Token ' + token);
      }
    }
  }
});

for (const [name, theme] of Object.entries(THEMES)) {
  for (const mode of ['classic', 'kid']) {
    test('Kontraste ' + name + '/' + mode, () => {
      const p = theme[mode];
      const failures = [];
      for (const [label, a, b, min] of CHECKS) {
        const r = ratio(p[a], p[b]);
        if (r < min - 0.005) failures.push(label + ' ' + r.toFixed(2) + ' < ' + min);
      }
      const whiteSolid = ratio('#ffffff', p['accent-solid']);
      if (whiteSolid < TEXT - 0.05) failures.push('white/accent-solid ' + whiteSolid.toFixed(2));
      const whiteHover = ratio('#ffffff', p['accent-solid-hover']);
      if (whiteHover < TEXT - 0.05) failures.push('white/accent-solid-hover ' + whiteHover.toFixed(2));
      // Gleiche-Zahlen-Fläche muss sich sichtbar von Zeile/Spalte abheben
      const sameVsPeer = ratio(p.same, p.peer);
      if (sameVsPeer < 1.12) failures.push('same/peer ' + sameVsPeer.toFixed(2) + ' < 1.12');
      assert.deepEqual(failures, [], name + '/' + mode + ': ' + failures.join('; '));
    });
  }
}
