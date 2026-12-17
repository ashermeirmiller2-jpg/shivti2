const assert = require('node:assert/strict');
const { createShiurNumbers } = require('./hotline-shiur-numbers');
const { smartSearch, buildSession } = require('./hotline-discovery');
const { createHotlineMonitor } = require('./hotline-monitor');

async function run() {
  let clock = Date.parse('2026-11-22T17:00Z');
  const secret = 'hotline-upgrade-test', storage = new Map();
  const read = async (key) => storage.get(key);
  const write = async (key, value, _message, options = {}) => {
    if (Object.hasOwn(options, 'expectedBytes')) {
      const current = storage.get(key) || null;
      if (current === null ? options.expectedBytes !== null : !options.expectedBytes || !current.equals(options.expectedBytes)) throw Object.assign(new Error('conflict'), { status: 409 });
    }
    storage.set(key, Buffer.from(value));
  };
  const codes = createShiurNumbers({ read, write });
  const records = await codes.assign([
    { id: 'a', title: 'Lesson 1 Chanukah', rabbiName: 'Rabbi Cohen', rabbiId: 'r', folderPath: [{ id: 'r', name: 'Rabbi Cohen' }, { id: 'f', name: 'Halacha series' }], recordingDate: '2026-11-01', category: 'Halacha', categoryId: 'h', durationSeconds: 600, streamUrl: '/audio' },
    { id: 'b', title: 'Lesson 2', rabbiName: 'Rabbi Cohen', rabbiId: 'r', folderPath: [{ id: 'r', name: 'Rabbi Cohen' }, { id: 'f', name: 'Halacha series' }], recordingDate: '2026-11-02', category: 'Halacha', categoryId: 'h', durationSeconds: 600, streamUrl: '/audio' },
    { id: 'c', title: 'Pesach', rabbiName: 'Rabbi Levi', rabbiId: 'levi', category: 'Parsha', categoryId: 'p', durationSeconds: 1200, streamUrl: '/audio' },
    { id: 'd', title: 'Short thought', rabbiName: 'Rabbi Levi', rabbiId: 'levi', category: 'Parsha', categoryId: 'p', durationSeconds: 300, streamUrl: '/audio' },
  ]);
  const restarted = createShiurNumbers({ read, write });
  assert.equal((await restarted.assign([...records].reverse()))[3].shiurNumber, records[0].shiurNumber);
  const [newCode] = await restarted.assign([{ id: 'new' }]);
  assert.ok(Number(newCode.shiurNumber) > Math.max(...records.map((r) => Number(r.shiurNumber))));
  const otherRegistry = createShiurNumbers({ read, write });
  const parallelRegistry = createShiurNumbers({ read, write });
  const [[left], [right]] = await Promise.all([otherRegistry.assign([{ id: 'race-a' }]), parallelRegistry.assign([{ id: 'race-b' }])]);
  assert.notEqual(left.shiurNumber, right.shiurNumber, 'Overlapping deployments must not assign the same number');
  assert.equal(JSON.parse(storage.get('hotline-shiur-numbers.json')).entries['race-a'], left.shiurNumber);
  const failingCodes = createShiurNumbers({ read: async () => null, write: async () => { throw new Error('offline'); } });
  await assert.rejects(failingCodes.assign([{ id: 'x' }]), /offline/);
  assert.equal(failingCodes.numberFor('x'), null, 'Do not advertise a number that was not durably saved');
  assert.equal(smartSearch(records, '26436', true).recordings.length, 2, 'Keypad search includes Rabbi names');
  assert.equal(smartSearch(records, '4252242', true).recordings.length, 2, 'Keypad search includes categories');
  assert.equal(smartSearch(records, '2643604252242', true).recordings.length, 2, 'Multiple words can cross metadata fields');
  assert.ok(smartSearch(records, '26437', true).approximate, 'Offer near matches for a mistyped keypad digit');
  assert.equal(smartSearch(records, 'please find Rabbi Cohen', false).recordings.length, 2);
  const session = buildSession(records, 20, { kind: 'rabbi', id: 'r' });
  assert.equal(session.reduce((sum, r) => sum + r.durationSeconds, 0), 1200);
  assert.equal(buildSession(records, 1).length, 0, 'Unknown or long audio must not overrun the session budget');
  assert.ok(buildSession(records, 10, {}, 2).reduce((sum, r) => sum + r.durationSeconds / 2, 0) <= 600);

  const monitor = createHotlineMonitor({ read, write, now: () => clock });
  monitor.note('audio', 'a'); monitor.note('audio', 'a');
  await monitor.flush();
  const newMonitor = createHotlineMonitor({ read, write, now: () => clock });
  await newMonitor.load();
  assert.equal(newMonitor.summary()[0].count, 2);
  console.log('Smart search, durable numbers, timed sessions and persistent monitoring passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
