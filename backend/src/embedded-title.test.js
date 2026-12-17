const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { probeEmbeddedTitle, usableEmbeddedTitle } = require('./embedded-title');

async function run() {
  const zone = 'America/New_York';
  assert.equal(usableEmbeddedTitle('Hilchos Shabbos 3', zone), 'Hilchos Shabbos 3');
  assert.equal(usableEmbeddedTitle('261028_1743', zone), '');
  assert.equal(usableEmbeddedTitle('Track 01', zone), '');
  assert.equal(usableEmbeddedTitle('Voice Memo', zone), '');
  assert.equal(usableEmbeddedTitle('', zone), '');

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'embedded-title-'));
  try {
    const make = (name, title) => {
      const file = path.join(directory, name);
      const args = ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '1'];
      if (title) args.push('-metadata', `title=${title}`);
      execFileSync('ffmpeg', [...args, '-y', file]);
      return fs.readFileSync(file);
    };
    assert.equal(await probeEmbeddedTitle(make('titled.mp3', 'פרשת בא Shmuz'), { timeZone: zone }), 'פרשת בא Shmuz');
    assert.equal(await probeEmbeddedTitle(make('stamp.mp3', '261028_1743'), { timeZone: zone }), '');
    assert.equal(await probeEmbeddedTitle(make('none.mp3', ''), { timeZone: zone }), '');
    assert.equal(await probeEmbeddedTitle(Buffer.from('not audio'), { timeZone: zone }), '');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  console.log('embedded title tests passed');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
