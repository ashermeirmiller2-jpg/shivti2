const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { searchCatalog } = require('./search-engine');

async function run() {
  const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const start = source.indexOf("app.get('/api/search'");
  const end = source.indexOf("\napp.post('/api/recordings", start);
  let handler;
  let unavailable = false;
  vm.runInNewContext(source.slice(start, end), {
    app: { get: (_path, callback) => { handler = callback; } }, searchCatalog,
    readContent: async () => ({ collections: [] }), readMapping: async () => ({}),
    listRecordings: async () => { if (unavailable) throw new Error('Drive offline'); return []; },
    getTorahAnytimeRecordings: async () => { throw new Error('External source offline'); },
    buildHome: () => ({ recordings: [{ id: 'a', title: 'Shabbat', rabbiName: 'Rabbi Cohen', recordingDate: '2026-11-08', durationSeconds: 1000 }] }),
  });
  async function request(query) {
    const response = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await handler({ query }, response);
    return response;
  }
  const matched = await request({ q: 'Shabbos Cohen', duration: 'short' });
  assert.equal(matched.code, 200);
  assert.equal(matched.body.results[0].id, 'a', 'External source outages must not hide Drive results');
  assert.equal((await request({ from: '2026-02-31' })).code, 400);
  assert.equal((await request({ from: '2026-11-10', to: '2026-11-01' })).code, 400);
  unavailable = true;
  assert.equal((await request({ q: 'test' })).code, 503);
  console.log('Search API contract, invalid dates and source-failure recovery passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
