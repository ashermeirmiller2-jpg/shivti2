function withDeadline(promise, milliseconds, message = 'Hotline source timed out') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); }),
  ]).finally(() => clearTimeout(timer));
}

// A short, valid PCM WAV lets the surrounding Gather continue if a source cannot open.
function unavailableAudio() {
  const rate = 8000;
  const samples = 3200;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample += 1) {
    const envelope = Math.min(1, sample / 80, (samples - sample) / 80);
    buffer.writeInt16LE(Math.round(Math.sin(sample * 2 * Math.PI * 440 / rate) * 1200 * envelope), 44 + sample * 2);
  }
  return buffer;
}

module.exports = { withDeadline, unavailableAudio };
