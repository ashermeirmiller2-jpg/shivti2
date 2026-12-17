const { spawn } = require('node:child_process');
const { displayRecordingTitle } = require('./recording-title');

const genericTitle = /^(?:untitled|unknown|track[ _-]?\d*|voice(?:[ _-]?(?:memo|recording))?[ _-]?\d*|(?:new[ _-])?recording[ _-]?\d*|audio[ _-]?\d*|memo[ _-]?\d*|no title)$/i;

function usableEmbeddedTitle(value, timeZone, israel) {
  const title = displayRecordingTitle(value, timeZone, israel);
  return title && !genericTitle.test(title) ? title : '';
}

// Reads the title tag (ID3/Vorbis/etc.) from the start of an audio file held in memory.
function probeEmbeddedTitle(buffer, { ffprobe = process.env.FFPROBE_PATH || 'ffprobe', timeZone, israel = false, timeoutMs = 10000 } = {}) {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const child = spawn(ffprobe, ['-v', 'error', '-show_entries', 'format_tags=title', '-of', 'default=noprint_wrappers=1:nokey=1', 'pipe:0'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(''); }, timeoutMs);
    child.stdout.on('data', (chunk) => { if (output.length < 4096) output += chunk; });
    child.on('error', () => finish(''));
    child.on('close', () => finish(usableEmbeddedTitle(output.split(/\r?\n/)[0], timeZone, israel)));
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}

module.exports = { probeEmbeddedTitle, usableEmbeddedTitle };
