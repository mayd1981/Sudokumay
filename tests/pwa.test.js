'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SW_PATH = path.join(ROOT, 'sw.js');
const VERSION_PATH = path.join(ROOT, 'version.js');
const PREFIX = 'sudokumay-';

function loadServiceWorker(initialCaches) {
  const listeners = {};
  const cacheStore = new Set(initialCaches);
  const deleted = [];
  let context;
  const sandbox = {
    console,
    URL,
    Promise,
    location: { origin: 'https://example.test' },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    fetch: async () => null,
    Request: class Request { constructor(url, opts) { this.url = url; this.opts = opts; } },
    Response: class Response {},
    caches: {
      keys: async () => Array.from(cacheStore),
      open: async () => ({ addAll: async () => {}, match: async () => null, put: async () => {} }),
      delete: async (key) => { deleted.push(key); cacheStore.delete(key); return true; },
    },
    importScripts: (file) => {
      // Nur die Versionsdatei aus dem Repo laden; keine echten SW-Imports.
      assert.equal(file, 'version.js');
      vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
    },
  };
  sandbox.self = sandbox;
  context = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SW_PATH, 'utf8'), context, { filename: 'sw.js' });
  return { listeners, deleted, cacheStore };
}

function readVersion() {
  const src = fs.readFileSync(VERSION_PATH, 'utf8');
  const m = src.match(/self\.SUDOKUMAY_VERSION\s*=\s*\{\s*v:\s*"([0-9]+\.[0-9]+\.[0-9]+)"/);
  assert.ok(m, 'Version in version.js');
  return m[1];
}

test('Service Worker löscht nur eigene alte Caches, keine fremden Apps derselben Origin', async () => {
  const version = readVersion();
  const current = PREFIX + version;
  const ownOld = [PREFIX + '0.0.1', PREFIX + '1.0.0'];
  const foreign = ['flowmay-1.1.0', 'sudokumay-1.1.4', 'heldenausbruch-1.1.0', 'andere-app-v1'].filter((k) => k.indexOf(PREFIX) !== 0);
  const sw = loadServiceWorker([current, ...ownOld, ...foreign]);
  assert.equal(typeof sw.listeners.activate, 'function', 'activate-Listener registriert');
  let pending;
  sw.listeners.activate({ waitUntil: (p) => { pending = p; } });
  await pending;
  assert.deepEqual(sw.deleted, ownOld, 'nur alte eigene Caches werden gelöscht');
  for (const key of ownOld) assert.equal(sw.cacheStore.has(key), false);
  assert.ok(sw.cacheStore.has(current), 'aktueller eigener Cache bleibt');
  for (const key of foreign) {
    assert.ok(sw.cacheStore.has(key), 'fremder Cache bleibt erhalten: ' + key);
  }
  const src = fs.readFileSync(SW_PATH, 'utf8');
  assert.ok(src.includes('CACHE_PREFIX'), 'SW nutzt ein eigenes Cache-Präfix');
  assert.ok(src.includes('k.indexOf(CACHE_PREFIX) === 0'), 'Filter beschränkt das Löschen auf eigene Caches');
});
