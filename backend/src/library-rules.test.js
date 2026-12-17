const assert = require('node:assert/strict');
const { matchesRecordingSearch, searchableRecordingText, unfinishedPosition } = require('./library-rules');

const recording = { title: 'Parsha Emunah', name: '2026.mp3', description: 'A practical lesson', rabbiName: 'Rabbi Cohen', category: 'Emunah', keywords: 'faith trust' };
assert.match(searchableRecordingText(recording), /faith trust/);
assert.equal(matchesRecordingSearch(recording, { query: 'practical' }), true);
assert.equal(matchesRecordingSearch(recording, { rabbi: 'Rabbi Cohen', category: 'Emunah' }), true);
assert.equal(matchesRecordingSearch(recording, { category: 'Halacha' }), false);
assert.equal(unfinishedPosition(120, 600), true);
assert.equal(unfinishedPosition(598, 600), false);
assert.equal(unfinishedPosition(2, 600), false);
console.log('library search and resume rules passed');
