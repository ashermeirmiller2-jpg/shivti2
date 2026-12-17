const assert = require('node:assert/strict');
const { groupParshaRecordings } = require('./parsha-groups.ts');

const recordings = [
  { id: 'a1', rabbiId: 'a', rabbiName: 'Rabbi Cohen' },
  { id: 'b1', rabbiId: 'b', rabbiName: 'Rabbi Levy' },
  { id: 'a2', rabbiId: 'a', rabbiName: 'Rabbi Cohen' },
  { id: 'c1', rabbiName: 'Rabbi David' },
  { id: 'a3', rabbiName: '  RABBI   COHEN ' },
  { id: 'c2', rabbiName: 'rabbi david' },
  { id: 'unknown1' },
  { id: 'unknown2' },
];
const before = JSON.stringify(recordings);
const groups = groupParshaRecordings(recordings);
assert.deepEqual(groups.map((group) => group.recordings.map((recording) => recording.id)), [
  ['a1', 'a2', 'a3'], ['b1'], ['c1', 'c2'], ['unknown1'], ['unknown2'],
]);
assert.equal(JSON.stringify(recordings), before, 'Grouping must not change other shelves or input ordering');
assert.equal(groups.flatMap((group) => group.recordings).length, recordings.length);
assert.deepEqual(groupParshaRecordings([]), []);
assert.equal(groupParshaRecordings([
  { id: '1', rabbiId: 'first', rabbiName: 'Same Name' },
  { id: '2', rabbiId: 'second', rabbiName: 'Same Name' },
]).length, 2, 'Different Rabbi IDs must remain distinct');
console.log('Parsha grouping tests passed');
