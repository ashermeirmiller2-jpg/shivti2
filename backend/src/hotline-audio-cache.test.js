const { execFileSync } = require('node:child_process');
const { createPreparedAudio, hotlinePreparationQueue } = require('./hotline-prepared-audio');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable, Writable } = require('node:stream');
const { once } = require('node:events');
const { createHotlineAudioCache } = require('./hotline-audio-cache');
const { unavailableAudio, withDeadline } = require('./hotline-reliability');

async function run() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'hotline-cache-test-'));
  try {
    let downloads = 0;
    const bytes = Buffer.from('test-mp3-content');
    const source = async () => { downloads += 1; return { stream: Readable.from([bytes]), contentType: 'audio/mpeg', size: bytes.length }; };
    const token = { kind: 'drive', id: 'one' };
    const cache = createHotlineAudioCache(directory, { maxEntries: 1 });
    const [first, concurrent] = await Promise.all([cache.open(token, source), cache.open(token, source)]);
    assert.equal(downloads, 1, 'Concurrent callers share one download');
    assert.equal(first.path, concurrent.path);
    assert.deepEqual(await fs.readFile(first.path), bytes);
    const seek = await cache.open({ ...token, offsetSeconds: 300 }, source);
    assert.equal(downloads, 1, 'Seeking reuses the completed file');
    assert.equal(seek.path, first.path);
    await cache.open({ kind: 'drive', id: 'two' }, source);
    await assert.rejects(fs.stat(first.path), { code: 'ENOENT' });
    await assert.rejects(cache.open({ kind: 'drive', id: 'bad' }, async () => { throw new Error('Source offline'); }), /Source offline/);
    await assert.rejects(cache.open({ kind: 'drive', id: 'empty' }, async () => ({ stream: Readable.from([]), contentType: 'audio/mpeg' })), /empty/);
    const collected = [];
    const response = new Writable({ write(chunk, _encoding, done) { collected.push(chunk); done(); } });
    response.type = () => response;
    const streamed = once(response, 'finish');
    const tiny = createHotlineAudioCache(path.join(directory, 'tiny'), { maxBytes: 4 });
    assert.equal((await tiny.open(token, source, response)).streamed, true);
    await streamed;
    assert.deepEqual(Buffer.concat(collected), bytes, 'Oversized audio still plays in full');
    const healthyChunks = [];
    const healthyResponse = new Writable({ write(chunk, _encoding, done) { healthyChunks.push(chunk); done(); } });
    healthyResponse.type = () => healthyResponse;
    const healthyEnd = once(healthyResponse, 'finish');
    await tiny.open({ kind: 'drive', id: 'unknown-size' }, async () => ({ stream: Readable.from([Buffer.from('abc'), Buffer.from('def'), Buffer.from('ghi')]), contentType: 'audio/mpeg' }), healthyResponse);
    await healthyEnd;
    assert.equal(Buffer.concat(healthyChunks).toString(), 'abcdefghi', 'A cache-size failure must not truncate live playback');
    const failedResponse = new Writable({ write(_chunk, _encoding, done) { done(); } });
    failedResponse.type = () => failedResponse;
    const failedEnd = once(failedResponse, 'finish');
    await assert.rejects(cache.open({ kind: 'drive', id: 'interrupted' }, async () => ({
      contentType: 'audio/mpeg', stream: Readable.from((async function* () {
        yield bytes;
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error('Source disconnected');
      })()),
    }), failedResponse), /Source disconnected/);
    await failedEnd;
    const items = ['featured', 'weekly', 'hanukkah', 'חנוכה', 'purim'].map((id, index) => ({ id, durationSeconds: 200 - 20 * index }));
    const shelfCatalog = {
      recordingsById: new Map(items.map(item => [item.id, item])),
      featured: [items[0]], parsha: [items[1], items[0]],
      holidays: [{ name: 'Purim', recordingIds: ['purim'] }, { name: 'Chanukah', recordingIds: ['hanukkah', 'חנוכה'] }],
    };
    const queued = (catalog) => hotlinePreparationQueue(catalog).map(({ recording, shelf }) => [recording.id, shelf]);
    assert.deepEqual(queued(shelfCatalog), [['featured', 'featured'], ['חנוכה', 'chanukah'], ['weekly', 'parsha'], ['hanukkah', 'chanukah']]);
    assert.deepEqual(queued({ ...shelfCatalog, holidays: [] }), [['featured', 'featured'], ['weekly', 'parsha']]);

    const preparedDirectory = path.join(directory, 'prepared');
    const prepared = createPreparedAudio(preparedDirectory, { reserveBytes: 0 });
    const fixture = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000',
      '-t', '12', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3', '-']);
    const sourceA = { key: 'a'.repeat(64), duration: 12, token: { kind: 'drive' } };
    const sourceB = { key: 'b'.repeat(64), duration: 12, token: { kind: 'external' } };
    const makeMp3 = async () => Readable.from([fixture]);
    await prepared.prepareNext([sourceA, sourceB], makeMp3);
    assert.ok(prepared.get(sourceA.key).index.position(4), 'Prepared copy has a seek index');
    assert.equal(prepared.get(sourceB.key), null, 'One preparation per pass');
    const storedPath = prepared.get(sourceA.key).path;
    const restarted = createPreparedAudio(preparedDirectory, { reserveBytes: 0 });
    await restarted.prepareNext([sourceA], () => assert.fail('A restart must reuse the prepared recording'));
    assert.equal(restarted.get(sourceA.key).path, storedPath);
    assert.ok(restarted.get(sourceA.key).index.position(8));
    await assert.rejects(restarted.prepareNext([sourceB], async () => Readable.from([fixture.subarray(0, 500)])), /incomplete/);
    assert.equal(restarted.get(sourceB.key), null, 'A partial file is never served');
    assert.equal(restarted.get(sourceA.key).path, storedPath, 'A partial catalog does not discard a saved copy');
    assert.deepEqual(await fs.readdir(preparedDirectory), [sourceA.key + '.mp3']);
    const rotation = createPreparedAudio(preparedDirectory, { reserveBytes: 0, maxBytes: 60000 });
    await rotation.prepareNext([sourceB, sourceA], makeMp3);
    assert.equal(rotation.get(sourceA.key), null, 'The previous shelf rotates out when space is needed');
    assert.ok(rotation.get(sourceB.key));
    const lowDisk = createPreparedAudio(preparedDirectory, { reserveBytes: Number.MAX_SAFE_INTEGER });
    assert.equal(await lowDisk.prepareNext([sourceA], () => assert.fail('A full disk must not start a download')), null);

    const wav = unavailableAudio();
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(4), wav.length - 8);
    await assert.rejects(withDeadline(new Promise(() => {}), 5), /timed out/);
    console.log('Hotline audio reuse, eviction, concurrent calls, source failures, and fallback WAV passed');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
