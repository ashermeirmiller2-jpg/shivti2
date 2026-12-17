const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

async function run() {
  let calls = 0;
  let now = 1000;
  let nextFetch = async () => ({ ok: true, json: async () => ({ value: 'ok' }) });
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/public-api-cache.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, {
    exports, require: () => ({ apiUrl: (path) => `https://example.test${path}` }),
    fetch: (...args) => { calls++; return nextFetch(...args); }, AbortController, setTimeout, clearTimeout,
    Date: { now: () => now },
  });
  const { fetchPublicJson, getCachedPublicJson, invalidatePublicCache } = exports;
  let finish;
  nextFetch = () => new Promise((resolve) => { finish = resolve; });
  const a = fetchPublicJson('/api/test', 100);
  const b = fetchPublicJson('/api/test', 100);
  assert.equal(calls, 1, 'Concurrent requests must share one fetch');
  finish({ ok: true, json: async () => ({ value: 'ok' }) });
  await Promise.all([a, b]);
  assert.equal(getCachedPublicJson('/api/test').value, 'ok');
  await fetchPublicJson('/api/test');
  assert.equal(calls, 1, 'Revisiting a page must reuse fresh data');
  now += 101;
  assert.equal(getCachedPublicJson('/api/test'), undefined);
  assert.equal(getCachedPublicJson('/api/test', true).value, 'ok', 'Expired data remains available while a page refreshes');
  nextFetch = async () => { throw new Error('Offline'); };
  await assert.rejects(fetchPublicJson('/api/test'), /Offline/);
  assert.equal(getCachedPublicJson('/api/test', true).value, 'ok', 'Refresh failures must not erase a previously loaded page');
  nextFetch = async () => ({ ok: true, json: async () => ({ value: 'new' }) });
  assert.equal((await fetchPublicJson('/api/test')).value, 'new');
  assert.equal(calls, 3);
  nextFetch = async () => ({ ok: false, json: async () => ({ error: 'Unavailable' }) });
  await assert.rejects(fetchPublicJson('/api/retry'), /Unavailable/);
  assert.equal(getCachedPublicJson('/api/retry'), undefined, 'Failed responses must not enter the cache');
  nextFetch = async () => ({ ok: true, json: async () => ({ value: 'recovered' }) });
  assert.equal((await fetchPublicJson('/api/retry')).value, 'recovered');
  nextFetch = async () => ({ ok: true, json: async () => ({ rabbis: [{ id: 'cohen', name: 'Rabbi Cohen', biography: 'Teacher', photoUrl: '/photo' }] }) });
  await fetchPublicJson('/api/home?summary=1');
  const before = calls;
  assert.equal((await fetchPublicJson('/api/rabbis')).rabbis[0].name, 'Rabbi Cohen');
  assert.equal((await fetchPublicJson('/api/rabbis/cohen?summary=1')).rabbi.biography, 'Teacher');
  assert.equal(calls, before, 'Home → Rabbis → profile metadata should require no additional requests');
  assert.equal(getCachedPublicJson('/api/rabbis/cohen'), undefined, 'Summary data must not replace the full profile contract');
  nextFetch = async () => ({ ok: true, json: async () => ({ value: 'ok' }) });
  for (let index = 0; index < 110; index++) await fetchPublicJson(`/api/search?q=${index}`);
  assert.equal(getCachedPublicJson('/api/search?q=0'), undefined, 'Cache growth must be bounded');
  assert.equal(getCachedPublicJson('/api/search?q=109').value, 'ok');
  let finishOld, finishNew;
  nextFetch = () => new Promise(resolve => { finishOld = resolve; });
  const oldRequest = fetchPublicJson('/api/cover');
  invalidatePublicCache();
  assert.equal(getCachedPublicJson('/api/search?q=109'), undefined);
  nextFetch = () => new Promise(resolve => { finishNew = resolve; });
  const newRequest = fetchPublicJson('/api/cover');
  finishOld({ ok: true, json: async () => ({ cover: 'old' }) });
  await oldRequest;
  assert.equal(getCachedPublicJson('/api/cover'), undefined, 'A request started before Admin saved must not restore stale covers');
  finishNew({ ok: true, json: async () => ({ cover: 'new' }) });
  await newRequest;
  assert.equal(getCachedPublicJson('/api/cover').cover, 'new');
  console.log('Public API cache: deduplication, expiry, retry, navigation reuse and bounds passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
