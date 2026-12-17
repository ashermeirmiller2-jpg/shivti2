// Keep one real MPEG Layer III frame boundary per second. Counting samples also
// works for variable bit rate files, where duration * bitrate gives a wrong seek.
const mpeg1Rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const lowRates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

function createMp3Index() {
  const offsets = [];
  let duration = 0;
  let fileOffset = 0;
  let pending = Buffer.alloc(0);
  let initial = true;
  let skip = 0;
  let valid = true;

  function append(chunk) {
    if (!valid) return;
    const bytes = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    pending = Buffer.alloc(0);
    if (initial) {
      if (bytes.length < 10) { pending = Buffer.from(bytes); return; }
      initial = false;
      if (bytes.toString('ascii', 0, 3) === 'ID3') {
        skip = 10 + ((bytes[6] & 127) * 2097152 + (bytes[7] & 127) * 16384
          + (bytes[8] & 127) * 128 + (bytes[9] & 127));
        if (bytes[3] === 4 && (bytes[5] & 16)) skip += 10;
      }
    }
    let cursor = Math.min(skip, bytes.length);
    skip -= cursor;
    while (cursor + 4 <= bytes.length) {
      const b = bytes[cursor + 1];
      const version = (b >> 3) & 3;
      const format = bytes[cursor + 2];
      const bitrate = (version === 3 ? mpeg1Rates : lowRates)[format >> 4];
      const rate = [44100, 48000, 32000][(format >> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      if (bytes[cursor] !== 255 || (b & 224) !== 224 || (b & 6) !== 2 || version === 1 || !bitrate || !rate) {
        // Known trailing tags are outside the audio. For other formats or broken
        // frame sequences the regular media decoder remains authoritative.
        if (bytes.toString('ascii', cursor, cursor + 3) !== 'TAG') valid = false;
        else skip = Infinity;
        return;
      }
      const length = Math.floor((version === 3 ? 144000 : 72000) * bitrate / rate) + ((format >> 1) & 1);
      if (cursor + length > bytes.length) break;
      const next = duration + (version === 3 ? 1152 : 576) / rate;
      if (next > offsets.length) offsets.push(fileOffset + cursor);
      duration = next;
      cursor += length;
    }
    fileOffset += cursor;
    pending = Buffer.from(bytes.subarray(cursor));
  }

  function position(seconds, complete = false) {
    if (!valid || !offsets.length) return null;
    const requested = Math.max(0, Math.floor(seconds));
    const second = complete ? Math.min(requested, Math.max(0, Math.floor(duration - 1))) : requested;
    return offsets[second] === undefined ? null : { start: offsets[second], offsetSeconds: second };
  }

  return { append, position, get duration() { return duration; }, get valid() { return valid; } };
}

module.exports = { createMp3Index };
