const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createMp3Index } = require('./hotline-mp3');

const MiB = 1024 * 1024;
const fileNamePattern = /^[a-f0-9]{64}\.mp3$/;

function hotlinePreparationQueue(catalog) {
  const shortestFirst = (ids) => ids.map(id => catalog.recordingsById.get(id)).filter(Boolean)
    .sort((a, b) => (Number(a.durationSeconds) || Infinity) - (Number(b.durationSeconds) || Infinity));
  const seen = new Set();
  const queue = [];
  const add = (recording, shelf) => {
    if (!recording || seen.has(recording.id)) return;
    seen.add(recording.id);
    queue.push({ recording, shelf });
  };

  for (const recording of shortestFirst(catalog.featured.map(item => item.id))) add(recording, 'featured');
  const chanukah = shortestFirst(catalog.holidays.find(holiday => holiday.name === 'Chanukah')?.recordingIds || []);
  const parsha = shortestFirst(catalog.parsha.map(item => item.id));
  // Share the remaining capacity between Chanukah and the weekly Parsha.
  for (let i = 0; i < Math.max(chanukah.length, parsha.length); i++) {
    add(chanukah[i], 'chanukah');
    add(parsha[i], 'parsha');
  }
  return queue;
}

function createPreparedAudio(directory, {
  maxBytes = 300 * MiB, maxFileBytes = 24 * MiB, reserveBytes = 256 * MiB,
  lifetimeMs = 7 * 24 * 60 * 60_000, timeoutMs = 240_000, now = Date.now,
} = {}) {
  const entries = new Map();
  const retryAfter = new Map();
  let bytes = 0;
  let running = false;
  let initialized = false;

  async function initialize() {
    const parent = await fsp.stat(path.dirname(directory)).catch(() => null);
    if (!parent?.isDirectory()) return;
    await fsp.mkdir(directory, { recursive: true });
    entries.clear();
    bytes = 0;
    for (const name of await fsp.readdir(directory)) {
      const file = path.join(directory, name);
      if (name === 'preparing.tmp') {
        await fsp.unlink(file);
        continue;
      }
      if (!fileNamePattern.test(name)) continue;
      const info = await fsp.stat(file);
      const index = createMp3Index();
      if (info.size <= maxFileBytes && bytes + info.size <= maxBytes && now() - info.mtimeMs < lifetimeMs) {
        for await (const chunk of fs.createReadStream(file)) index.append(chunk);
      }
      if (index.valid && index.duration > 0) {
        entries.set(name.slice(0, -4), {
          path: file, index, size: info.size, createdAt: info.mtimeMs, contentType: 'audio/mpeg',
        });
        bytes += info.size;
      } else {
        await fsp.unlink(file);
      }
    }
    initialized = true;
  }

  async function prepareNext(candidates, prepare) {
    if (running) return null;
    running = true;
    try {
      if (!initialized) await initialize();
      if (!initialized || !candidates.length) return null;
      // Scope protection against eviction to the recordings that can fit in the
      // budget. The live Chanukah shelf alone can be larger than the entire cache.
      const wanted = new Set();
      let shelfBudget = maxBytes;
      for (const item of candidates) {
        const size = entries.get(item.key)?.size ?? (item.duration ? item.duration * 4000 + 4096 : maxFileBytes);
        if (size > maxFileBytes || size > shelfBudget) continue;
        wanted.add(item.key);
        shelfBudget -= size;
      }
      for (const key of retryAfter.keys()) if (!wanted.has(key)) retryAfter.delete(key);
      const remove = async (key, entry) => {
        await fsp.unlink(entry.path).catch(error => { if (error.code !== 'ENOENT') throw error; });
        entries.delete(key);
        bytes -= entry.size;
      };
      for (const [key, entry] of entries) {
        if (now() - entry.createdAt >= lifetimeMs) await remove(key, entry);
      }
      const waiting = candidates.filter(item => wanted.has(item.key) && !entries.has(item.key) && (retryAfter.get(item.key) || 0) <= now());
      if (!waiting.length) return null;
      const disk = await fsp.statfs(directory);
      const available = disk.bavail * disk.bsize - reserveBytes;
      const fits = (item, limit) => limit > 0 && (!item.duration || item.duration * 4000 + 4096 <= limit);
      let limit = Math.min(maxFileBytes, maxBytes - bytes, available);
      let item = waiting.find(candidate => fits(candidate, limit));
      if (!item) {
        // A partially loaded catalog during startup should not discard saved
        // recordings. Make room for the current shelves only when necessary.
        const obsolete = [...entries].filter(([key]) => !wanted.has(key)).sort((a, b) => a[1].createdAt - b[1].createdAt);
        const recoverable = obsolete.reduce((total, [, entry]) => total + entry.size, 0);
        if (!waiting.some(candidate => fits(candidate, Math.min(maxFileBytes, maxBytes - bytes + recoverable, available + recoverable)))) {
          return null;
        }
        let reclaimed = 0;
        for (const [key, entry] of obsolete) {
          await remove(key, entry);
          reclaimed += entry.size;
          limit = Math.min(maxFileBytes, maxBytes - bytes, available + reclaimed);
          item = waiting.find(candidate => fits(candidate, limit));
          if (item) break;
        }
      }
      if (!item) return null;
      const signal = AbortSignal.timeout(timeoutMs);
      const file = path.join(directory, item.key + '.mp3');
      const temporary = path.join(directory, 'preparing.tmp');
      const index = createMp3Index();
      let size = 0;
      try {
        const source = await prepare(item.token, signal);
        const meter = new Transform({
          transform(chunk, _encoding, done) {
            size += chunk.length;
            if (size > limit) return done(Object.assign(new Error('Prepared audio exceeds its disk budget'), { code: 'PREPARED_BUDGET' }));
            index.append(chunk);
            done(null, chunk);
          },
        });
        await pipeline(source, meter, fs.createWriteStream(temporary, { flags: 'wx' }), { signal });
        if (!index.valid || index.duration < 1 || item.duration && index.duration < item.duration * 0.9) {
          throw Object.assign(new Error('Prepared audio is incomplete'), { code: 'PREPARED_INCOMPLETE' });
        }
        const info = await fsp.stat(temporary);
        await fsp.rename(temporary, file);
        entries.set(item.key, { path: file, index, size, createdAt: info.mtimeMs, contentType: 'audio/mpeg' });
        bytes += size;
        retryAfter.delete(item.key);
        return { shelf: item.shelf, source: item.token.kind, duration: Math.round(index.duration) };
      } catch (error) {
        retryAfter.set(item.key, now() + 30 * 60_000);
        await fsp.unlink(temporary).catch(() => {});
        error.preparationSource = item.token.kind;
        error.preparationSeconds = item.duration;
        throw error;
      }
    } finally {
      running = false;
    }
  }

  function get(key) {
    const entry = entries.get(key);
    return entry && now() - entry.createdAt < lifetimeMs ? entry : null;
  }

  function status() {
    return { ready: entries.size, bytes, maxBytes };
  }

  return { get, prepareNext, status };
}

module.exports = { createPreparedAudio, hotlinePreparationQueue };
