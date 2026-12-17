'use strict';

const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const bytesPerSecond = 8000;
const frameBytes = 320;
const jump = { 1: -60, 3: 60, 4: -300, 6: 300 };

function createHotlineStream({ directory, secret, decode, encode, onPosition }) {
  const ready = new Map();
  const preparing = new Set();
  const outcomes = new Map();
  const active = new Set();
  const ttl = 2 * 60 * 60 * 1000;

  async function prepare(key, entry, rate = 1) {
    if (!entry?.path || ready.has(key) || preparing.has(key) || preparing.size >= 1) return;
    preparing.add(key);
    let filename;
    try {
      await fs.mkdir(directory, { recursive: true });
      filename = path.join(directory, randomUUID() + '.ulaw');
      await new Promise((resolve, reject) => execFile(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-nostdin', '-v', 'error', '-threads', '1', '-i', entry.path, '-vn', '-map', '0:a:0',
        ...(rate === 1 ? [] : ['-af', `atempo=${rate}`]), '-ac', '1', '-ar', '8000', '-c:a', 'pcm_mulaw', '-f', 'mulaw', '-fs', String(bytesPerSecond * 10800), filename,
      ], { timeout: 90000 }, error => error ? reject(error) : resolve()));
      const { size } = await fs.stat(filename);
      if (!size || size >= bytesPerSecond * 10800) return;
      while (ready.size >= 6 || [...ready.values()].reduce((sum, row) => sum + row.size, size) > 144 * 1024 * 1024) {
        const [oldKey, old] = ready.entries().next().value;
        ready.delete(oldKey);
        await fs.unlink(old.filename).catch(() => {});
      }
      ready.set(key, { filename, size });
      filename = null;
    } catch {
      // An unavailable prepared copy leaves regular playback available.
    } finally {
      preparing.delete(key);
      if (filename) await fs.unlink(filename).catch(() => {});
    }
  }

  function offer(key, callId, state) {
    if (!ready.has(key) || active.size >= 16) return null;
    const id = randomUUID();
    return { id, bearer: encode({ type: 'hotline-stream', id, key, callId, playbackId: state.playbackId,
      offset: state.offsetSeconds, rate: state.rate }, secret(), Date.now(), Math.floor(ttl / 1000)) };
  }

  function take(id, callId) {
    const next = outcomes.get(id);
    if (next?.callId !== callId) return null;
    outcomes.delete(id);
    return next;
  }

  function attach(server) {
    const { WebSocketServer } = require('ws');
    const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
    // No prepared files are referenced across a server restart.
    fs.readdir(directory).then(files => Promise.all(files.filter(file => /^[a-f0-9-]+\.ulaw$/.test(file))
      .map(file => fs.unlink(path.join(directory, file)).catch(() => {})))).catch(() => {});
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {});
      const bearer = req.headers.authorization?.match(/^Bearer (.{1,2048})$/i)?.[1];
      const ticket = bearer && decode(bearer, secret());
      const entry = ticket?.type === 'hotline-stream' && ready.get(ticket.key);
      if (req.url !== '/api/hotline/stream' || !entry || active.size >= 16 || active.has(ticket.id)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      wss.handleUpgrade(req, socket, head, ws => {
        active.add(ticket.id);
        play(ws, ticket, entry);
      });
    });
  }

  function play(ws, ticket, entry) {
    let stream, media, timer, opened = false, closed = false, paused = false, reading = false, revision = 0;
    let cursor = Math.min(entry.size - 1, Math.max(0, Math.floor(ticket.offset / ticket.rate * bytesPerSecond)));
    let nextFrame = performance.now();
    const frame = Buffer.alloc(frameBytes);
    const send = (event, data = {}) => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ event, streamSid: stream, ...data }), () => {});
    };
    function position() {
      return Math.max(0, cursor / bytesPerSecond * ticket.rate);
    }
    function finish(digit, completed = false) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      clearTimeout(startTimeout);
      clearTimeout(sessionTimeout);
      active.delete(ticket.id);
      media?.close().catch(() => {});
      const outcome = { callId: ticket.callId, offset: position(), digit, completed };
      outcomes.set(ticket.id, outcome);
      while (outcomes.size > 128) outcomes.delete(outcomes.keys().next().value);
      const timeout = setTimeout(() => {
        if (outcomes.get(ticket.id) === outcome) outcomes.delete(ticket.id);
      }, 60000);
      timeout.unref();
      onPosition(ticket.playbackId, position(), entry.size / bytesPerSecond * ticket.rate);
      ws.close();
    }
    const startTimeout = setTimeout(() => finish(), 5000);
    const sessionTimeout = setTimeout(() => finish(), ttl);
    ws.on('error', () => finish());
    ws.on('close', () => finish());
    ws.on('message', async raw => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.event === 'start' && !opened) {
        opened = true;
        if (msg.start?.callSid !== ticket.callId) return finish();
        stream = msg.start.streamSid || msg.streamSid;
        if (!stream) return finish();
        try { media = await fs.open(entry.filename, 'r'); } catch { return finish(); }
        if (closed) { await media.close().catch(() => {}); return; }
        clearTimeout(startTimeout);
        timer = setInterval(async () => {
          if (closed || paused || reading || ws.bufferedAmount > 8192 || performance.now() < nextFrame) return;
          if (cursor >= entry.size) return finish(undefined, true);
          const current = revision;
          reading = true;
          try {
            const { bytesRead } = await media.read(frame, 0, frameBytes, cursor);
            if (closed || paused || revision !== current) return;
            if (!bytesRead) return finish(undefined, true);
            cursor += bytesRead;
            nextFrame = Math.max(performance.now() - 5, nextFrame) + 40;
            send('media', { media: { payload: frame.subarray(0, bytesRead).toString('base64') } });
            onPosition(ticket.playbackId, position(), entry.size / bytesPerSecond * ticket.rate);
          } catch { finish(); }
          finally { reading = false; }
        }, 5);
      } else if (msg.event === 'dtmf' && media && !closed) {
        const digit = String(msg.dtmf?.digit || '');
        if (Object.hasOwn(jump, digit)) {
          revision++;
          send('clear');
          cursor = Math.min(Math.max(0, entry.size - bytesPerSecond), Math.max(0, cursor + jump[digit] * bytesPerSecond / ticket.rate));
          paused = false;
          nextFrame = 0;
        } else if (digit === '2') {
          revision++;
          paused = !paused;
          if (paused) send('clear');
          nextFrame = 0;
        } else if (/^[*#0789]$/.test(digit)) {
          send('clear');
          finish(digit);
        }
      } else if (msg.event === 'stop') {
        finish();
      }
    });
  }

  return { prepare, offer, take, attach };
}

module.exports = { createHotlineStream };
