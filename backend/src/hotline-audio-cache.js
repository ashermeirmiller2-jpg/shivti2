const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { setTimeout: delay } = require('node:timers/promises');
const { pipeline } = require('node:stream/promises');
const { createMp3Index } = require('./hotline-mp3');
const { withDeadline } = require('./hotline-reliability');

function createHotlineAudioCache(directory, { indexedPlayback = false, maxBytes = 256 * 1024 * 1024, maxEntries = 6, maxFileBytes = Math.min(maxBytes, 96 * 1024 * 1024), loadTimeoutMs = 6000, firstByteTimeoutMs = 2000, maxPending = 3, lifetimeMs = 6 * 60 * 60 * 1000 } = {}) {
  const entries = new Map();
  const pending = new Map();
  const writing = new Map();
  let initialized;
  let totalBytes = 0;
  let generation = 0;

  async function evict() {
    for (const [key, entry] of entries) {
      if (Date.now() - entry.createdAt <= lifetimeMs && entries.size <= maxEntries && totalBytes <= maxBytes) continue;
      entries.delete(key); totalBytes -= entry.size;
      await fsp.unlink(entry.path).catch(() => {});
    }
  }

  function keyFor(token) {
    return crypto.createHash('sha256').update(JSON.stringify([token.kind, token.id || token.url])).digest('hex');
  }

  async function open(token, openSource, response = null, onStart = () => {}) {
    await evict();
    const key = keyFor(token);
    if (entries.has(key)) return entries.get(key);
    if (pending.has(key)) {
      const entry = await withDeadline(pending.get(key), loadTimeoutMs, 'Audio is still loading');
      if (!entry?.path) throw new Error('Audio could not be cached');
      return entry;
    }
    if (pending.size >= maxPending) throw new Error('Audio is busy. Please retry.');
    const download = (async () => {
      // Entries are process-local. On a persistent disk an old generation would
      // otherwise survive every deploy, outside both the byte and entry limits.
      initialized ||= (async () => {
        await fsp.mkdir(directory, { recursive: true });
        const files = await fsp.readdir(directory);
        await Promise.all(files.filter(name => /^[a-f0-9]{64}-\d+\.audio$/.test(name))
          .map(name => fsp.unlink(path.join(directory, name)).catch(() => {})));
      })().catch(error => { initialized = null; throw error; });
      await initialized;
      const filePath = path.join(directory, `${key}-${generation++}.audio`);
      let source;
      let live = false;
      let sourceFailed = false;
      try {
        source = await openSource(token);
        // Do not send an empty or stalled source to SignalWire as if it were valid audio.
        await new Promise((resolve, reject) => {
          if (source.stream.readableLength > 0) return resolve();
          const cleanup = () => {
            clearTimeout(timer);
            source.stream.removeListener('readable', ready);
            source.stream.removeListener('end', empty);
            source.stream.removeListener('error', failed);
            source.stream.removeListener('close', empty);
          };
          const ready = () => { cleanup(); source.stream.readableLength ? resolve() : reject(new Error('Audio source is empty')); };
          const empty = () => { cleanup(); reject(new Error('Audio source is empty')); };
          const failed = (error) => { cleanup(); reject(error); };
          const timer = setTimeout(() => failed(new Error('Audio source did not send data')), firstByteTimeoutMs);
          source.stream.once('readable', ready);
          source.stream.once('end', empty);
          source.stream.once('error', failed);
          source.stream.once('close', empty);
          if (source.stream.destroyed || source.stream.readableEnded) empty();
        });
        // Oversized audio is streamed without keeping an unbounded temporary copy.
        if (Number(source.size) > maxFileBytes) {
          if (!response) { source.stream.destroy(); throw new Error('Audio is too large to cache'); }
          if (response.destroyed || response.writableEnded) { source.stream.destroy(); return { streamed: true }; }
          response.type(source.contentType);
          source.stream.on('error', () => { if (!response.writableEnded) response.end(); });
          onStart();
          source.stream.pipe(response);
          return { streamed: true };
        }
        if (response && !response.destroyed && !response.writableEnded) {
          response.type(source.contentType);
          // SignalWire starts receiving bytes while the temporary seek copy is written.
          onStart();
          source.stream.pipe(response);
          live = true;
        }
        let size = 0;
        const index = indexedPlayback && /^audio\/(mpeg|mp3)(?:;|$)/i.test(source.contentType) ? createMp3Index() : null;
        const meter = new PassThrough();
        meter.on('data', (chunk) => {
          size += chunk.length;
          index?.append(chunk);
          if (size > maxFileBytes) meter.destroy(new Error('Temporary audio cache limit reached'));
        });
        const branch = new PassThrough();
        source.stream.once('error', (error) => {
          sourceFailed = true; branch.destroy(error);
          if (live && !response.writableEnded) response.end();
        });
        source.stream.pipe(branch);
        const writer = fs.createWriteStream(filePath);
        const progress = { path: filePath, index, writer, complete: false, size: source.size };
        writing.set(key, progress);
        await pipeline(branch, meter, writer);
        progress.complete = true;
        if (!size) throw new Error('Audio source is empty');
        const entry = { index, path: filePath, contentType: source.contentType, size, createdAt: Date.now() };
        entries.set(key, entry); totalBytes += size;
        await evict();
        return entries.get(key) || null;
      } catch (error) {
        if (!live || sourceFailed) source?.stream.destroy();
        await fsp.unlink(filePath).catch(() => {});
        // A full cache or disk error must not cut off a healthy live stream.
        if (live && !sourceFailed) return { streamed: true };
        throw error;
      } finally {
        writing.delete(key);
      }
    })();
    pending.set(key, download);
    download.finally(() => { if (pending.get(key) === download) pending.delete(key); }).catch(() => {});
    return response ? download : withDeadline(download, loadTimeoutMs, 'Audio source took too long');
  }

  async function get(token) {
    await evict();
    const key = keyFor(token);
    return entries.get(key) || (pending.has(key)
      ? withDeadline(pending.get(key), 150).catch(() => null)
      : null);
  }

  async function atOffset(token, seconds, waitMs, openSource) {
    let starting = Boolean(openSource);
    if (openSource) open(token, openSource).catch(() => {}).finally(() => { starting = false; });
    const key = keyFor(token);
    const deadline = performance.now() + waitMs;
    do {
      const entry = entries.get(key);
      if (entry) return entry.index?.position(seconds, true) ? { entry } : null;
      const progress = writing.get(key);
      if (progress) {
        if (!progress.index?.valid) return null;
        const frame = progress.index.position(seconds);
        if (frame && progress.writer.bytesWritten > frame.start) return { progress, frame };
      }
      if ((!starting && !pending.has(key)) || performance.now() >= deadline) return null;
      await delay(30);
    } while (true);
  }

  return { open, get, keyFor, atOffset };
}

module.exports = { createHotlineAudioCache };
