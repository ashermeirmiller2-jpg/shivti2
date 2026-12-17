const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const { once } = require('node:events');
const { tmpdir } = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { decodeToken, encodeToken } = require('./hotline');
const { createHotlineStream } = require('./hotline-stream');

(async () => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'shivti-stream-test-'));
  const server = http.createServer();
  let ws;
  try {
    let offset;
    const player = createHotlineStream({ directory: path.join(dir, 'audio'), secret: () => 'test',
      encode: encodeToken, decode: decodeToken, onPosition: (_, value) => { offset = value; } });
    player.attach(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const file = path.join(dir, 'source.wav');
    const bytes = 8000 * 2 * 90;
    const wav = Buffer.alloc(44 + bytes);
    wav.write('RIFF'); wav.writeUInt32LE(bytes + 36, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40);
    await fs.writeFile(file, wav);
    await player.prepare('fixture', { path: file });
    const offer = player.offer('fixture', 'call', { offsetSeconds: 10, rate: 1, playbackId: 'play' });
    assert.ok(offer);
    ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/api/hotline/stream', { headers: {
      Authorization: 'Bearer ' + offer.bearer,
    } });
    const timeout = setTimeout(() => ws.terminate(), 3000);
    await once(ws, 'open');
    const waitFor = event => new Promise((resolve, reject) => {
      const closed = () => reject(new Error('Media connection closed'));
      const receive = raw => {
        if (JSON.parse(raw).event !== event) return;
        ws.off('message', receive);
        ws.off('close', closed);
        resolve();
      };
      ws.on('message', receive);
      ws.once('close', closed);
    });
    const first = waitFor('media');
    ws.send(JSON.stringify({ event: 'start', start: { callSid: 'call', streamSid: 'test' } }));
    await first;
    for (const [digit, target] of [['3', 70], ['1', 10], ['6', 89], ['4', 0]]) {
      const cleared = waitFor('clear');
      const sent = performance.now();
      ws.send(JSON.stringify({ event: 'dtmf', dtmf: { digit } }));
      await cleared;
      await waitFor('media');
      assert.ok(performance.now() - sent < 500, 'Skip should not require a new HTTP audio fetch');
      assert.ok(Math.abs(offset - target) < 0.5);
    }
    const close = once(ws, 'close');
    ws.send(JSON.stringify({ event: 'dtmf', dtmf: { digit: '*' } }));
    await close;
    clearTimeout(timeout);
    assert.equal(player.take(offer.id, 'call').digit, '*');
    console.log('One stream handled all four jumps and returned to the previous menu');
  } finally {
    ws?.terminate();
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
