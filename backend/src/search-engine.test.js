const assert = require('node:assert/strict');
const { searchCatalog } = require('./search-engine');
const recordings = [
  { id: 'a', title: 'Shabbat and the home', rabbiName: 'Rabbi Cohen', category: 'Halacha', categoryPath: [{ name: 'Jewish Law' }], recordingDate: '2026-11-08', durationSeconds: 1200 },
  { id: 'b', title: 'Learning together', description: 'Shabbat and the home', rabbiName: 'Rabbi Levy', category: 'Parsha', recordingDate: '2026-11-09', durationSeconds: 2400 },
  { id: 'c', title: 'Hanukkah', rabbiName: 'Rabbi David', category: 'Holidays', recordingDate: '2025-12-01', durationSeconds: 4000 },
  { id: 'd', title: 'שַׁבָּת', rabbiName: 'Rabbi Levi', category: 'Hebrew', recordingDate: '2026-11-10' },
];
const collections = [{ title: 'Favorites', recordingIds: ['a'] }, { title: 'Shabbat collection', recordingIds: ['a', 'b'] }, { title: 'Disabled', enabled: false, recordingIds: ['a'] }];
const run = (options) => searchCatalog(recordings, collections, options);
assert.deepEqual(run({ q: 'home shabbos' }).results.map((item) => item.id), ['a', 'b']);
assert.equal(run({ q: 'Rabbi Cohen on Shabbos' }).results[0].id, 'a');
assert.equal(run({ q: 'Hanukakh' }).results[0].id, 'c');
assert.equal(run({ q: 'Chanookah' }).results[0].id, 'c');
assert.equal(run({ q: 'שבת' }).results[0].id, 'd');
assert.equal(run({ q: '"home the"' }).results.length, 0);
assert.equal(run({ q: '"and the home"' }).results.length, 2);
assert.equal(run({ category: 'Jewish Law', collection: 'Favorites' }).results[0].id, 'a');
assert.equal(run({ collection: 'Shabbat collection' }).results.length, 2);
assert.equal(run({ collection: 'Disabled' }).results.length, 0);
assert.deepEqual(run({ duration: 'short' }).results.map((item) => item.id), ['a']);
assert.equal(run({ duration: 'long' }).results[0].id, 'c');
assert.deepEqual(run({ from: '2026-11-09', to: '2026-11-09' }).results.map((item) => item.id), ['b']);
assert.equal(run({ sort: 'newest' }).results[0].id, 'd');
assert.equal(run({ sort: 'oldest' }).results[0].id, 'c');
assert.equal(run({ sort: 'shortest' }).results.at(-1).id, 'd');
assert.equal(run({ q: 'doesnotexist' }).results.length, 0);
assert.equal(run({ q: '' }).results.length, 4);
assert.ok(run({ q: 'shabbos', rabbi: 'Rabbi Cohen' }).filters.rabbis.includes('Rabbi Levy'), 'Query facets must allow switching Rabbis');
const large = Array.from({ length: 5000 }, (_, index) => ({ ...recordings[index % 4], id: String(index) }));
const start = performance.now();
assert.equal(searchCatalog(large, [], { q: 'Cohen Shabbos' }).results.length, 1250);
console.log(`Search matching, ranking, Hebrew, spelling, collections, filters and sorting passed; 5,000 recordings in ${Math.round(performance.now() - start)}ms`);
