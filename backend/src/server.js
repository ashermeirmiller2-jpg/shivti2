const { browserSecurity, adminOriginAllowed, loginBudget, storagePath, publicWriteGate } = require('./request-security');
const { createHotlineDirectory } = require('./hotline-directory');
const bornsteinChanukahRecordings = require('./bornstein-chanukah.json');
const { kestenbaumProfile } = require('./kestenbaum');
const { rabbiArtworkUrl, applyRabbiArtwork } = require('./rabbi-artwork');
const { createShiurNumbers } = require('./hotline-shiur-numbers');
const { createHotlineMonitor } = require('./hotline-monitor');
const { breitowitzProfile } = require('./breitowitz');
const { folderLibrary } = require('./rabbi-library');
const { createHotlineContacts } = require('./hotline-contacts');
const crypto = require('node:crypto');
const { searchCatalog } = require('./search-engine');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { PassThrough, Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const express = require('express');
const {createStudyIndex} = require('./study-index');
const uploadFolders = require('./upload-folders');
const { createDriveUploads } = require('./drive-uploads');
const multer = require('multer');
const { registerRecordingAdmin } = require('./recording-admin');
const { allowedMimeTypes, isValidImage, maxImageBytes } = require('./image-validation');
const { categoryValidationError, compareCategories, deleteCategoryAndPromoteChildren, findCategoryForFolderPath, getCategoryPath, getDescendantCategoryIds, normalizeCategoryCalendarSettings, updateCategory, validateCategoryParent } = require('./category-tree');
const { getDateAwareFeaturedRecordings, getHomepageFeaturedRecordings, getHolidayShelves, getRecordingsForThisWeekParsha, getThisWeekParsha, getNextParshaChange, getWeeklyParshaSourceCategoryId, initializeHomeCalendar } = require('./home-calendar');
const { matchesRecordingSearch } = require('./library-rules');
const { google } = require('googleapis');
const { initializeRecordingCalendar, newestRecordingFirst, recordingDateForFile } = require('./recording-date');
const { displayRecordingTitle, hasDisplayableRecordingTitle } = require('./recording-title');
const { probeEmbeddedTitle } = require('./embedded-title');
const { fetchTorahAnytimeRecordings } = require('./torahanytime');
const { logDriveError } = require('./drive-error');
const { audioTokenFor, hotlineSegmentSeconds, decodeToken, exactWebhookUrl, introAudioUrlForCall, isHotlineEnabled, normalizeCatalog, verifySignalWireSignature } = require('./hotline');
const { createHotlineStream } = require('./hotline-stream');
const { createHotlineMenu } = require('./hotline-menu');
const { startHotlineFailoverSetup } = require('./hotline-failover');
const { createCallerLibrary } = require('./hotline-library');
const { createMp3Index } = require('./hotline-mp3');
const { seekableSource } = require('./hotline-ranges');
const { createPreparedAudio, hotlinePreparationQueue } = require('./hotline-prepared-audio');
const { createHotlineAudioCache } = require('./hotline-audio-cache');
const { withDeadline, unavailableAudio } = require('./hotline-reliability');

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function writeStreamToFile(stream, filePath) {
  return new Promise((resolve, reject) => {
    const writer = fs.createWriteStream(filePath);
    stream.on('error', reject);
    writer.on('error', reject);
    writer.on('finish', resolve);
    stream.pipe(writer);
  });
}

let hotlineSeeksInFlight = 0;
async function streamCachedAudio(entry, res, start = 0, onStart = () => {}, end = entry.size - 1) {
  if (res.destroyed) return;
  const size = end - start + 1;
  const ranges = res.req.range(size, { combine: true });
  if (ranges === -1) {
    res.status(416).set('Content-Range', `bytes */${size}`).end();
    return;
  }
  const range = ranges?.type === 'bytes' && ranges.length === 1 ? ranges[0] : null;
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Length': String(range ? range.end - range.start + 1 : size),
    'Content-Type': start ? 'audio/mpeg' : entry.contentType,
    'Accept-Ranges': 'bytes',
    ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` } : {}),
  };
  const file = await fsp.open(entry.path, 'r');
  try {
    if (res.destroyed) return;
    res.status(range ? 206 : 200).set(headers);
    if (res.req.method === 'HEAD') { res.end(); return; }
    onStart();
    const stream = file.createReadStream({
      start: start + (range?.start || 0), end: range ? start + range.end : end, autoClose: false,
    });
    await pipeline(stream, res);
  } finally {
    await file.close();
  }
}

async function streamContinuousHotlineAudio(audio, res, onStart, timing = {}, timeoutMs = 3000, contentLength, measure) {
  // Wait only for the first playable bytes, not the complete shiur.
  await new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      audio.removeListener('readable', ready);
      audio.removeListener('end', empty);
      audio.removeListener('error', failed);
      audio.removeListener('close', closed);
    };
    const ready = () => { if (audio.readableLength > 0) { cleanup(); resolve(); } };
    const empty = () => { cleanup(); reject(new Error('Audio source is empty')); };
    const failed = (error) => { cleanup(); reject(error); };
    const closed = () => { cleanup(); reject(new Error('Audio source closed')); };
    audio.on('readable', ready);
    audio.once('end', empty);
    audio.once('error', failed);
    audio.once('close', closed);
    timer = setTimeout(() => failed(new Error('Audio source did not start')), timeoutMs);
    if (audio.readableLength > 0) ready();
    else if (audio.destroyed || audio.readableEnded) empty();
  });
  if (res.destroyed) return;
  res.status(200).set({ 'Cache-Control': 'no-store', 'Content-Type': 'audio/mpeg' });
  if (contentLength) res.set('Content-Length', String(contentLength));
  if (res.req.method === 'HEAD') { res.end(); return; }
  onStart(timing);
  // Backpressure bounds memory while a complete, uninterrupted MP3 is delivered.
  if (measure) await pipeline(audio, measure, res);
  else await pipeline(audio, res);
}

// Read only bytes already committed to the shared seek copy. A caller pressing
// a key while the file is downloading can continue from any indexed second.
async function streamGrowingMp3(progress, frame, res, onStart, deadline) {
  const file = await fsp.open(progress.path, 'r');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  const audio = Readable.from((async function* () {
    let offset = frame.start;
    while (!controller.signal.aborted) {
      const available = progress.writer.bytesWritten - offset;
      if (available > 0) {
        const buffer = Buffer.allocUnsafe(Math.min(65536, available));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
        if (!bytesRead) throw new Error('Cached audio is incomplete');
        offset += bytesRead;
        yield buffer.subarray(0, bytesRead);
      } else if (progress.complete || progress.writer.writableFinished) {
        return;
      } else if (progress.writer.destroyed) {
        throw new Error('Audio download was interrupted');
      } else {
        await new Promise(resolve => setTimeout(resolve, 30));
      }
    }
  })(), { objectMode: false });
  try {
    await streamContinuousHotlineAudio(audio, res, onStart, { offsetSeconds: frame.offsetSeconds },
      Math.max(1, deadline - performance.now()), progress.size > frame.start ? progress.size - frame.start : undefined);
  } finally {
    res.removeListener('close', cancel);
    controller.abort();
    audio.destroy();
    await file.close();
  }
}

async function streamAudioFromOffset(entry, offsetSeconds, res, onStart, rate = 1, deadline = performance.now() + 3800, segmentEnd = 0) {
  const frame = rate === 1 && entry.index?.position(offsetSeconds, true);
  if (frame) {
    const next = segmentEnd && segmentEnd + 1 < entry.index.duration ? entry.index.position(segmentEnd) : null;
    return streamCachedAudio(entry, res, frame.start, () =>
      onStart({ offsetSeconds: frame.offsetSeconds, duration: entry.index.duration,
        ...(next ? { segmentEnd: next.offsetSeconds } : {}) }), next ? next.start - 1 : entry.size - 1);
  }
  if (hotlineSeeksInFlight >= 3) throw new Error('Audio seeking is busy. Please retry.');
  hotlineSeeksInFlight += 1;
  let transcoder;
  let output;
  const cancel = () => { transcoder?.kill(); output?.destroy(); };
  res.once('close', cancel);
  try {
    const probe = entry.audioProbe ||= runCommand(process.env.FFPROBE_PATH || 'ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', entry.path,
    ], { timeout: 1500 }).then(({ stdout }) => Number(stdout.trim()));
    const duration = await withDeadline(probe, Math.max(1, Math.min(350, deadline - performance.now()))).catch(() => {
      return NaN;
    });
    const offset = duration > 0 && offsetSeconds >= duration - 1 ? Math.max(0, duration - 5) : offsetSeconds;
    if (res.destroyed) return;
    const copyMp3 = rate === 1 && /^audio\/(?:mpeg|mp3)(?:;|$)/i.test(entry.contentType);
    transcoder = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-ss', String(offset), '-i', entry.path,
      '-map', '0:a:0', '-vn', '-map_metadata', '-1',
      ...(segmentEnd ? ['-t', String((segmentEnd - offset) / rate)] : []),
      ...(copyMp3 ? ['-c:a', 'copy'] : [
        ...(rate !== 1 ? ['-af', `atempo=${rate}`] : []),
        '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '48k',
      ]),
      '-f', 'mp3', 'pipe:1',
    ]);
    output = new PassThrough();
    transcoder.stdin.end();
    transcoder.stderr.resume();
    transcoder.stdout.pipe(output, { end: false });
    transcoder.once('error', (error) => output.destroy(error));
    transcoder.stdout.once('error', (error) => output.destroy(error));
    transcoder.once('close', (code) => code === 0 ? output.end() : output.destroy(new Error('Hotline audio conversion failed')));
    await streamContinuousHotlineAudio(output, res, onStart, { offsetSeconds: offset, ...(duration > 0 ? { duration } : {}), ...(segmentEnd ? { segmentEnd } : {}) }, Math.max(1, deadline - performance.now()));
  } finally {
    res.removeListener('close', cancel);
    cancel();
    hotlineSeeksInFlight -= 1;
  }
}

const app = express();
const port = Number(process.env.PORT || 8080);
const folderId = process.env.RECORDINGS_FOLDER_ID || '1G-RZM80l31sM3vgjLsEzxiRF1AHm6na3';
const localCredentialPath = '/home/codespace/.config/darchei-torah/google-service-account.json';
const dataDirectory = process.env.DARCHEI_TORAH_DATA_DIR || path.join('/tmp', 'darchei-torah-data');
const coversDirectory = path.join(dataDirectory, 'covers');
const mappingPath = path.join(dataDirectory, 'covers.json');
const contentPath = path.join(dataDirectory, 'content.json');
const analyticsPath = 'analytics.json';
const githubContentsToken = process.env.GITHUB_CONTENTS_TOKEN?.trim() || null;
const githubContentsRepository = process.env.GITHUB_CONTENTS_REPOSITORY?.trim() || 'DTorah/Darchei-Torah';
const githubContentsBranch = process.env.GITHUB_CONTENTS_BRANCH?.trim() || 'shivti-content';
const githubContentsEnabled = Boolean(githubContentsToken);
const recordingTimeZone = process.env.RECORDING_TIME_ZONE || 'America/New_York';
const hebcalLocation = (process.env.HEBCAL_LOCATION || 'diaspora').trim().toLowerCase();
if (!['diaspora', 'israel'].includes(hebcalLocation)) throw new Error('HEBCAL_LOCATION must be diaspora or israel');
const hebcalIsrael = hebcalLocation === 'israel';
const torahAnytimeSpeakerId = process.env.TORAHANYTIME_SPEAKER_ID || '1210';
const torahAnytimeSpeakerName = 'Rabbi Menachem Feifer';
const sessionDurationSeconds = 8 * 60 * 60;
const cookieName = 'darchei_torah_admin';
const driveFolderMimeType = 'application/vnd.google-apps.folder';
const driveShortcutMimeType = 'application/vnd.google-apps.shortcut';
// Any file (regardless of the MIME type Drive reports) whose extension matches one of these is treated as audio.
// Drive frequently mislabels real audio files as application/octet-stream or an unrelated generic type.
const audioFallbackExtensions = new Set(['3g2', '3gp', '3gpp', 'aac', 'ac3', 'aif', 'aiff', 'alac', 'amr', 'ape', 'caf', 'flac', 'm4a', 'm4b', 'mid', 'midi', 'mka', 'mp3', 'mp4', 'oga', 'ogg', 'ogx', 'opus', 'wav', 'wma', 'weba', 'webm']);
const audioMimeTypesByExtension = new Map([
  ['3g2', 'audio/3gpp2'],
  ['3gp', 'audio/3gpp'],
  ['3gpp', 'audio/3gpp'],
  ['aac', 'audio/aac'],
  ['ac3', 'audio/ac3'],
  ['aif', 'audio/aiff'],
  ['aiff', 'audio/aiff'],
  ['alac', 'audio/mp4'],
  ['amr', 'audio/amr'],
  ['ape', 'audio/x-ape'],
  ['caf', 'audio/x-caf'],
  ['flac', 'audio/flac'],
  ['m4a', 'audio/mp4'],
  ['m4b', 'audio/mp4'],
  ['mid', 'audio/midi'],
  ['midi', 'audio/midi'],
  ['mka', 'audio/x-matroska'],
  ['mp3', 'audio/mpeg'],
  ['mp4', 'audio/mp4'],
  ['oga', 'audio/ogg'],
  ['ogg', 'audio/ogg'],
  ['ogx', 'audio/ogg'],
  ['opus', 'audio/opus'],
  ['wav', 'audio/wav'],
  ['wma', 'audio/x-ms-wma'],
  ['weba', 'audio/webm'],
  ['webm', 'audio/webm'],
]);
let driveClient;
const discoveryCacheTtlMs = 5 * 60 * 1000;
const durationHydrationRefreshMs = 2 * 60 * 1000;
const durationProbeCooldownMs = 6 * 60 * 60 * 1000;
let discoveryCache = null;
let discoveryPromise = null;
const driveContentsCache = new Map();
const driveContentsPromises = new Map();
const maxDriveContentsCacheEntries = 128;
let githubBranchPromise = null;
const persistentCache = new Map();
const persistentCacheTtlMs = 30 * 1000;
const maxPersistentCacheEntries = 64;
const maxPersistentCacheBytes = 20 * 1024 * 1024;
const maintenanceMemoryReserve = 192 * 1024 * 1024;
let contentMutationTail = Promise.resolve();
let analyticsMutationTail = Promise.resolve();
let torahAnytimeCache = null;
let torahAnytimePromise = null;

function setBoundedCache(cache, key, value, maxEntries) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

function cacheStoredFile(relativePath, value) {
  persistentCache.delete(relativePath);
  if (value.length > maxPersistentCacheBytes) return;
  setBoundedCache(persistentCache, relativePath, { createdAt: Date.now(), value }, maxPersistentCacheEntries);
  let retainedBytes = 0;
  for (const [key, entry] of [...persistentCache].reverse()) {
    retainedBytes += entry.value.length;
    if (retainedBytes > maxPersistentCacheBytes) persistentCache.delete(key);
  }
}

function hasMaintenanceHeadroom() {
  // availableMemory reflects the container limit and includes other processes.
  return typeof process.availableMemory !== 'function' || process.availableMemory() >= maintenanceMemoryReserve;
}

app.disable('x-powered-by');
app.use(browserSecurity);
const adminLoginBudget = loginBudget();
const limitPublicWrites = publicWriteGate();

function safeErrorCode(error) {
  const status =
    error?.response?.status ??
    error?.code ??
    error?.status ??
    null;

  if (status === 401) return 'drive_authentication';
  if (status === 403) return 'drive_authorization';
  if (status === 404) return 'drive_folder_not_found';
  if (status >= 400) return 'drive_api_error';

  if (error?.message?.includes('ENOENT')) return 'credential_file_missing';
  if (error?.message?.includes('JSON')) return 'credential_parse_error';
  if (error?.message?.toLowerCase().includes('credential')) return 'credential_error';

  return 'unknown_drive_error';
}

function storageError(message, status) {
  const error = new Error(message);
  error.status = status;
  error.code = 'durable_storage_error';
  return error;
}

function githubContentPath(relativePath) {
  return relativePath.split('/').map(encodeURIComponent).join('/');
}

async function githubRequest(pathname, options = {}) {
  const response = await fetch(`https://api.github.com${pathname}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${githubContentsToken}`,
      'User-Agent': 'shivti-content-store',
      ...options.headers,
    },
  });
  if (response.status === 404) return { response, body: null };
  if (!response.ok) throw storageError(`GitHub content storage request failed (${response.status})`, response.status);
  return { response, body: await response.json() };
}

async function ensureGithubBranch() {
  if (!githubContentsEnabled) return;
  if (githubBranchPromise) return githubBranchPromise;
  githubBranchPromise = (async () => {
    const branch = await githubRequest(`/repos/${githubContentsRepository}/git/ref/heads/${encodeURIComponent(githubContentsBranch)}`);
    if (branch.response.ok) return;
    const main = await githubRequest(`/repos/${githubContentsRepository}/git/ref/heads/main`);
    if (!main.response.ok || !main.body?.object?.sha) throw storageError('Unable to initialize GitHub content branch', main.response.status);
    const created = await fetch(`https://api.github.com/repos/${githubContentsRepository}/git/refs`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${githubContentsToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'shivti-content-store',
      },
      body: JSON.stringify({ ref: `refs/heads/${githubContentsBranch}`, sha: main.body.object.sha }),
    });
    if (!created.ok && created.status !== 422) throw storageError(`Unable to create GitHub content branch (${created.status})`, created.status);
  })();
  try {
    await githubBranchPromise;
  } catch (error) {
    githubBranchPromise = null;
    throw error;
  }
}

async function readStoredFile(relativePath, { strict = false, fresh = false } = {}) {
  storagePath(dataDirectory, relativePath);
  const cached = persistentCache.get(relativePath);
  if (!fresh && cached && Date.now() - cached.createdAt < persistentCacheTtlMs) return cached.value;
  if (!githubContentsEnabled) {
    try {
      const value = await fsp.readFile(storagePath(dataDirectory, relativePath));
      cacheStoredFile(relativePath, value);
      return value;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  await ensureGithubBranch();
  const result = await githubRequest(`/repos/${githubContentsRepository}/contents/${githubContentPath(relativePath)}?ref=${encodeURIComponent(githubContentsBranch)}`);
  if (!result.response.ok) {
    if (strict && result.response.status !== 404) throw storageError('Unable to read hotline library', result.response.status);
    return null;
  }
  let content = result.body;
  if (content.encoding !== 'base64') {
    const blob = await githubRequest(`/repos/${githubContentsRepository}/git/blobs/${content.sha}`);
    content = blob.body;
  }
  if (!content?.content) throw storageError('GitHub content storage returned an unreadable file', 502);
  const value = Buffer.from(content.content.replace(/\n/g, ''), 'base64');
  cacheStoredFile(relativePath, value);
  return value;
}

async function writeStoredFile(relativePath, bytes, message, options = {}) {
  storagePath(dataDirectory, relativePath);
  const value = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (!githubContentsEnabled) {
    const filePath = storagePath(dataDirectory, relativePath);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    if (Object.hasOwn(options, 'expectedBytes')) {
      const current = await fsp.readFile(filePath).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
      if (current === null ? options.expectedBytes !== null : !options.expectedBytes || !current.equals(options.expectedBytes)) throw storageError('Stored content changed', 409);
    }
    await fsp.writeFile(filePath, value);
  } else {
    await ensureGithubBranch();
    const existing = await githubRequest(`/repos/${githubContentsRepository}/contents/${githubContentPath(relativePath)}?ref=${encodeURIComponent(githubContentsBranch)}`);
    if (Object.hasOwn(options, 'expectedBytes')) {
      if (!existing.response.ok && existing.response.status !== 404) throw storageError('Unable to verify stored content', existing.response.status);
      let content = existing.body;
      if (existing.response.ok && content.encoding !== 'base64') content = (await githubRequest(`/repos/${githubContentsRepository}/git/blobs/${content.sha}`)).body;
      const current = existing.response.status === 404 ? null : Buffer.from(String(content.content || '').replace(/\n/g, ''), 'base64');
      if (current === null ? options.expectedBytes !== null : !options.expectedBytes || !current.equals(options.expectedBytes)) throw storageError('Stored content changed', 409);
    }
    const response = await fetch(`https://api.github.com/repos/${githubContentsRepository}/contents/${githubContentPath(relativePath)}`, {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${githubContentsToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'shivti-content-store',
      },
      body: JSON.stringify({ message, content: value.toString('base64'), branch: githubContentsBranch, ...(existing.body?.sha ? { sha: existing.body.sha } : {}) }),
    });
    if (!response.ok) throw storageError(`Unable to write GitHub content storage (${response.status})`, response.status);
  }
  cacheStoredFile(relativePath, value);
}

async function deleteStoredFile(relativePath, message) {
  storagePath(dataDirectory, relativePath);
  if (!githubContentsEnabled) {
    try { await fsp.unlink(storagePath(dataDirectory, relativePath)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  } else {
    await ensureGithubBranch();
    const existing = await githubRequest(`/repos/${githubContentsRepository}/contents/${githubContentPath(relativePath)}?ref=${encodeURIComponent(githubContentsBranch)}`);
    if (!existing.response.ok) return;
    const response = await fetch(`https://api.github.com/repos/${githubContentsRepository}/contents/${githubContentPath(relativePath)}`, {
      method: 'DELETE',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${githubContentsToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'shivti-content-store',
      },
      body: JSON.stringify({ message, sha: existing.body.sha, branch: githubContentsBranch }),
    });
    if (!response.ok) throw storageError(`Unable to delete GitHub content storage (${response.status})`, response.status);
  }
  persistentCache.delete(relativePath);
}

function driveErrorDetails(error) {
  const response = error?.response;
  const apiError = response?.data?.error;
  return {
    code: safeErrorCode(error),
    status: response?.status ?? error?.status ?? error?.code ?? null,
    reason: apiError?.errors?.[0]?.reason ?? null,
    message: apiError?.message ?? error?.message ?? null,
  };
}

function requestedContentRange(range, size) {
  if (!range || !size) return null;
  const match = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (!match) return null;
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || start > requestedEnd || start >= size) return null;
  return {
    value: `bytes ${start}-${Math.min(requestedEnd, size - 1)}/${size}`,
    length: Math.min(requestedEnd, size - 1) - start + 1,
  };
}


function getCredentials() {
  const configured = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  const raw = configured?.startsWith('{') ? configured : fs.readFileSync(configured || localCredentialPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string' || typeof parsed.project_id !== 'string') {
    throw new Error('invalid credentials');
  }
  return { ...parsed, private_key: parsed.private_key.replace(/\\n/g, '\n') };
}

async function getDrive() {
  if (driveClient) return driveClient;
  const auth = new google.auth.GoogleAuth({ credentials: getCredentials(), scopes: ['https://www.googleapis.com/auth/drive.readonly'], clientOptions: { transporterOptions: { timeout: 15000 } } });
  await withDeadline(auth.getAccessToken(), 12000, 'Drive authorization timed out');
  driveClient = google.drive({ version: 'v3', auth, timeout: 15000 });
  return driveClient;
}

function fileExtension(name) {
  return String(name || '').toLowerCase().split('.').pop() || '';
}

function isAudioFile(file) {
  if (!file.id || !file.name || file.mimeType === driveFolderMimeType || file.mimeType === driveShortcutMimeType) return false;
  if (file.mimeType?.startsWith('audio/')) return true;
  const extension = fileExtension(file.name);
  // A video container with zero-by-zero reported dimensions has no visual track and is really audio-only.
  const audioOnlyVideo = file.mimeType?.startsWith('video/') &&
    file.videoMediaMetadata?.width === 0 &&
    file.videoMediaMetadata?.height === 0;
  if (audioOnlyVideo) return true;
  // Drive frequently mislabels real audio files (octet-stream, unrecognized/generic types); trust the extension.
  return audioFallbackExtensions.has(extension);
}

function audioContentType(file) {
  if (!isAudioFile(file)) return null;
  if (file.mimeType?.startsWith('audio/')) return file.mimeType;
  if (file.mimeType?.startsWith('video/')) return `audio/${file.mimeType.slice('video/'.length)}`;
  return audioMimeTypesByExtension.get(fileExtension(file.name)) || 'application/octet-stream';
}

async function resolveShortcut(file) {
  const targetId = file.shortcutDetails?.targetId;
  const targetMimeType = file.shortcutDetails?.targetMimeType;
  if (!targetId) return null;
  if (targetMimeType === driveFolderMimeType) return { id: targetId, name: file.name, mimeType: driveFolderMimeType };
  try {
    const drive = await getDrive();
    const response = await drive.files.get({
      fileId: targetId,
      fields: 'id,name,mimeType,size,createdTime,modifiedTime,videoMediaMetadata',
      supportsAllDrives: false,
    });
    return { ...response.data, name: file.name || response.data.name };
  } catch {
    return null;
  }
}

async function fetchDriveContents(parentId, diagnostics = null) {
  const drive = await getDrive();
  const files = [];
  let pageToken;
  do {
    const response = await drive.files.list({
      q: `'${parentId}' in parents and trashed = false`,
      fields: 'nextPageToken, files(id, name, mimeType, size, createdTime, modifiedTime, videoMediaMetadata, shortcutDetails)',
      orderBy: 'createdTime desc', pageSize: 1000, pageToken, spaces: 'drive',
    });
    files.push(...(response.data.files || []));
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken);

  const resolved = [];
  for (const file of files) {
    if (diagnostics) diagnostics.totalFiles += 1;
    if (file.mimeType === driveShortcutMimeType) {
      if (diagnostics) diagnostics.shortcuts += 1;
      const target = await resolveShortcut(file);
      if (target) resolved.push(target);
      else if (diagnostics) diagnostics.unresolvedShortcuts += 1;
      continue;
    }
    resolved.push(file);
  }

  const recordings = [];
  const folders = [];
  for (const file of resolved) {
    if (!file.id || !file.name) continue;
    if (file.mimeType === driveFolderMimeType) {
      folders.push(file);
      if (diagnostics) diagnostics.folders += 1;
      continue;
    }
    if (isAudioFile(file)) {
      recordings.push(file);
      if (diagnostics) diagnostics.audioRecognized += 1;
      continue;
    }
    if (diagnostics) {
      const key = file.mimeType || 'unknown';
      diagnostics.rejectedByMimeType[key] = (diagnostics.rejectedByMimeType[key] || 0) + 1;
    }
  }
  return { recordings, folders };
}

async function listDriveContents(parentId, diagnostics = null) {
  const cached = driveContentsCache.get(parentId);
  if (cached && Date.now() - cached.createdAt < discoveryCacheTtlMs) {
    if (diagnostics) {
      diagnostics.totalFiles += cached.contents.recordings.length + cached.contents.folders.length;
      diagnostics.folders += cached.contents.folders.length;
      diagnostics.audioRecognized += cached.contents.recordings.length;
    }
    return cached.contents;
  }
  const pending = driveContentsPromises.get(parentId);
  if (pending) return pending;
  const request = fetchDriveContents(parentId, diagnostics).then((contents) => {
    setBoundedCache(driveContentsCache, parentId, { createdAt: Date.now(), contents }, maxDriveContentsCacheEntries);
    return contents;
  }).finally(() => driveContentsPromises.delete(parentId));
  driveContentsPromises.set(parentId, request);
  return request;
}

async function listRecordings() {
  const discovery = await getRecordingDiscovery();
  return discovery.entries.map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath }));
}

async function listRecordingEntries(parentId, ownerFolder = null, visited = new Set(), initialContents = null, folderPath = [], diagnostics = null) {
  const entries = [];
  const pending = [{ parentId, ownerFolder, initialContents, folderPath }];
  while (pending.length) {
    const current = pending.pop();
    if (!current || visited.has(current.parentId)) continue;
    visited.add(current.parentId);
    const contents = current.initialContents || await listDriveContents(current.parentId, diagnostics);
    entries.push(...contents.recordings.map((file) => ({
      file,
      folder: current.ownerFolder,
      folderPath: current.folderPath,
    })));
    for (const folder of contents.folders) {
      pending.push({
        parentId: folder.id,
        ownerFolder: current.ownerFolder || folder,
        initialContents: null,
        folderPath: [...current.folderPath, folder],
      });
    }
  }
  return entries;
}

let durationHydrationInFlight = false;
let hotlinePreparationInFlight = false;
let websiteAudioConversionsInFlight = 0;
async function scheduleDurationHydration(discovery) {
  if (durationHydrationInFlight || !hasMaintenanceHeadroom()) return;
  const missing = discovery.entries.filter(({ file }) => !Number.isFinite(Number(file.videoMediaMetadata?.durationMillis)));
  if (!missing.length) return;
  durationHydrationInFlight = true;
  try {
    const content = await readContent();
    // Process a bounded batch so this never blocks requests or overwhelms Drive/ffmpeg.
    const candidates = missing.filter(({ file }) => {
      const saved = content.recordings[file.id] || {};
      const hasDuration = Number.isFinite(Number(saved.durationSeconds)) && Number(saved.durationSeconds) > 0;
      const recentlyProbed = saved.durationProbedAt && Date.now() - Date.parse(saved.durationProbedAt) < durationProbeCooldownMs;
      return !hasDuration && !recentlyProbed;
    }).slice(0, 2);
    for (const { file } of candidates) {
      if (!hasMaintenanceHeadroom()) break;
      await hydrateRecordingAnalysis(content, file);
    }
  } catch (error) {
    console.error('duration hydration sweep failed', error?.message || error);
  } finally {
    durationHydrationInFlight = false;
  }
}

async function getRecordingDiscovery() {
  if (discoveryCache && Date.now() - discoveryCache.createdAt < discoveryCacheTtlMs) {
    return discoveryCache;
  }
  if (discoveryPromise) return discoveryPromise;
  discoveryPromise = (async () => {
    const diagnostics = { totalFiles: 0, folders: 0, shortcuts: 0, unresolvedShortcuts: 0, audioRecognized: 0, rejectedByMimeType: {} };
    const rootContents = await listDriveContents(folderId, diagnostics);
    const entries = await listRecordingEntries(folderId, null, new Set(), rootContents, [], diagnostics);
    const value = { createdAt: Date.now(), rootContents, entries, diagnostics };
    discoveryCache = value;
    return value;
  })();
  try {
    return await discoveryPromise;
  } finally {
    discoveryPromise = null;
  }
}

function invalidateRecordingDiscovery() {
  discoveryCache = null;
}

async function assertFolderUnderRoot(requestedFolderId) {
  if (requestedFolderId === folderId) return { id: folderId, name: 'Recordings', parentId: null, folderPath: [] };
  if (discoveryCache && Date.now() - discoveryCache.createdAt < discoveryCacheTtlMs) {
    const rootFolder = discoveryCache.rootContents.folders.find((folder) => folder.id === requestedFolderId);
    if (rootFolder) return { id: rootFolder.id, name: rootFolder.name, parentId: folderId, folderPath: [rootFolder] };
    for (const entry of discoveryCache.entries) {
      const index = (entry.folderPath || []).findIndex((folder) => folder.id === requestedFolderId);
      if (index >= 0) return { ...entry.folderPath[index], parentId: index ? entry.folderPath[index - 1].id : folderId, folderPath: entry.folderPath.slice(0, index + 1) };
    }
  }
  const drive = await getDrive();
  const initial = await drive.files.get({ fileId: requestedFolderId, fields: 'id,name,mimeType,parents', supportsAllDrives: false });
  if (initial.data.mimeType !== driveFolderMimeType) throw new Error('not a recordings folder');
  const requested = { id: initial.data.id, name: initial.data.name, parentId: initial.data.parents?.[0] || null };
  const folderPath = [{ id: requested.id, name: requested.name }];
  const visited = new Set([requestedFolderId]);
  let parents = initial.data.parents;
  let currentId = parents?.[0];
  // Collect the folder path while verifying that the folder is under the recordings root.
  while (currentId && !visited.has(currentId)) {
    if (parents?.includes(folderId)) return { ...requested, folderPath };
    visited.add(currentId);
    const response = await drive.files.get({ fileId: currentId, fields: 'id,name,mimeType,parents', supportsAllDrives: false });
    if (response.data.mimeType !== driveFolderMimeType) throw new Error('not a recordings folder');
    folderPath.unshift({ id: response.data.id, name: response.data.name });
    parents = response.data.parents;
    currentId = parents?.[0];
  }
  if (parents?.includes(folderId)) return { ...requested, folderPath };
  const error = new Error('folder is outside recordings root');
  error.code = 404;
  throw error;
}

function canonicalRabbiName(value) {
  return typeof value === 'string'
    ? value.replace(/\bRabbi\s+[EY]\.?\s+Feldst(?:ei|ie)n\b/gi, 'Rabbi Y Feldstein')
    : value;
}

function publicFolder(folder, parentId) {
  return { id: folder.id, name: canonicalRabbiName(folder.name), parentId };
}

function toRabbiFromFolder(folder, saved = {}) {
  const name = canonicalRabbiName(String(saved.name || folder.name || '').trim());
  return {
    id: saved.id || folder.id,
    name: name || folder.name,
    description: canonicalRabbiName(saved.description || saved.biography || `Explore ${folder.name}'s shiurim`),
    biography: canonicalRabbiName(saved.biography || ''),
    photoUrl: saved.photoUrl || null,
    featured: Boolean(saved.featured),
    enabled: saved.enabled !== false,
    sortOrder: Number(saved.sortOrder || 0),
  };
}

function mergeRabbis(content, folders = []) {
  const saved = Array.isArray(content.rabbis) ? content.rabbis : [];
  const byId = new Map();
  const byName = new Map();
  const assign = (value) => {
    const candidate = value && value.name ? { ...value, name: canonicalRabbiName(String(value.name).trim()), description: canonicalRabbiName(value.description), biography: canonicalRabbiName(value.biography) } : value;
    if (!candidate || !candidate.name) return;
    const idKey = String(candidate.id || candidate.name).trim();
    if (idKey) byId.set(idKey, { ...(byId.get(idKey) || {}), ...candidate });
    if (candidate.id) byId.set(String(candidate.id).trim(), { ...(byId.get(String(candidate.id).trim()) || {}), ...candidate });
    const lowerName = String(candidate.name).trim().toLowerCase();
    if (lowerName) byName.set(lowerName, { ...(byName.get(lowerName) || {}), ...candidate });
  };
  for (const profile of [breitowitzProfile, kestenbaumProfile]) assign({ ...profile, ...saved.find((rabbi) => rabbi.id === profile.id) });
  for (const rabbi of saved) {
    assign(rabbi);
  }

  for (const folder of folders) {
    if (!folder || !folder.id || !folder.name) continue;
    const savedRabbi = byId.get(folder.id) || byName.get(canonicalRabbiName(String(folder.name).trim()).toLowerCase()) || {};
    const candidate = toRabbiFromFolder(folder, savedRabbi);
    assign(candidate);
  }
  const merged = new Map();
  for (const rabbi of [...byId.values(), ...byName.values()]) {
    const key = String(rabbi.id || rabbi.name).trim();
    if (!key) continue;
    merged.set(key, { ...(merged.get(key) || {}), ...rabbi, name: String(rabbi.name).trim() });
  }
  return [...merged.values()].filter((rabbi) => rabbi && rabbi.name).sort((a, b) => (Number(a.sortOrder || 0) - Number(b.sortOrder || 0)) || a.name.localeCompare(b.name));
}

async function getTorahAnytimeRecordings() {
  if (torahAnytimeCache && torahAnytimeCache.expiresAt > Date.now()) return torahAnytimeCache.recordings;
  if (!torahAnytimePromise) {
    const speakerIds = [...new Set([String(torahAnytimeSpeakerId), '414', '657'])];
    torahAnytimePromise = Promise.allSettled(speakerIds.map((speakerId) => fetchTorahAnytimeRecordings({ speakerId })))
      .then((results) => {
        const recordings = [...bornsteinChanukahRecordings];
        let failed = false;
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') recordings.push(...result.value);
          else {
            failed = true;
            console.error('TorahAnytime discovery failed', { speakerId: speakerIds[index], message: result.reason?.message });
            recordings.push(...(torahAnytimeCache?.recordings || []).filter((recording) =>
              String(recording.externalSpeakerId || torahAnytimeSpeakerId) === speakerIds[index]));
          }
        });
        const byId = new Map();
        recordings.forEach((recording) => { if (!byId.has(recording.id)) byId.set(recording.id, recording); });
        torahAnytimeCache = { recordings: [...byId.values()], expiresAt: Date.now() + (failed ? (recordings.length ? 60000 : 0) : 15 * 60000) };
        return torahAnytimeCache.recordings;
      })
      .finally(() => { torahAnytimePromise = null; });
  }
  // A refresh never holds up an already-populated public library.
  return torahAnytimeCache?.recordings.length ? torahAnytimeCache.recordings : torahAnytimePromise;
}

function hebrewYearFromFolderName(name) {
  return String(name || '').match(/(?:^|\D)(5\d{3})(?=\D|$)/)?.[1] || null;
}

function mapTorahAnytimeYearFolders(recordings, driveFolders = []) {
  const foldersByYear = new Map();
  const sortedFolders = [...driveFolders].sort((left, right) => {
    const leftName = String(left.name || '').trim();
    const rightName = String(right.name || '').trim();
    const leftExact = /^5\d{3}$/.test(leftName) ? 0 : 1;
    const rightExact = /^5\d{3}$/.test(rightName) ? 0 : 1;
    return leftExact - rightExact || leftName.localeCompare(rightName, 'en', { numeric: true });
  });
  for (const folder of sortedFolders) {
    const year = hebrewYearFromFolderName(folder.name);
    if (year && folder.id && !foldersByYear.has(year)) foldersByYear.set(year, folder);
  }
  return recordings.map((recording) => {
    if ([breitowitzProfile.id, kestenbaumProfile.id].includes(recording.rabbiId)) return recording;
    const year = hebrewYearFromFolderName(recording.folderPath?.[1]?.name);
    const existingFolder = foldersByYear.get(year);
    if (!existingFolder) return recording;
    return {
      ...recording,
      folderPath: [recording.folderPath[0], { id: existingFolder.id, name: existingFolder.name }],
    };
  });
}

function sign(value) { return crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET || '').update(value).digest('base64url'); }
function makeSession(username) { const payload = Buffer.from(JSON.stringify({ username, expiresAt: Math.floor(Date.now() / 1000) + sessionDurationSeconds })).toString('base64url'); return `${payload}.${sign(payload)}`; }
function constantTimeEqual(left, right) {
  const leftBytes = Buffer.from(String(left));
  const rightBytes = Buffer.from(String(right));
  return leftBytes.length === rightBytes.length && crypto.timingSafeEqual(leftBytes, rightBytes);
}
function adminConfigurationValid() {
  return Boolean(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD && process.env.ADMIN_SESSION_SECRET && Buffer.byteLength(process.env.ADMIN_SESSION_SECRET) >= 32);
}
function isAdmin(req) {
  const auth = req.get('authorization');
  const cookie = req.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  const token = cookie || (auth?.startsWith('Bearer ') ? auth.slice(7) : null);
  if (!token || !process.env.ADMIN_SESSION_SECRET) return false;
  if (!adminConfigurationValid() || token.length > 2048) return false;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined || !constantTimeEqual(signature, sign(payload))) return false;
  try { const session = JSON.parse(Buffer.from(payload, 'base64url').toString()); return session.username === process.env.ADMIN_USERNAME && Number.isSafeInteger(session.expiresAt) && session.expiresAt > Math.floor(Date.now() / 1000); } catch { return false; }
}
function requireAdmin(req, res, next) { res.set('Cache-Control', 'no-store'); if (!adminOriginAllowed(req)) return res.status(403).json({ error: 'Untrusted admin origin' }); if (!isAdmin(req)) return res.status(401).json({ error: 'Admin authentication required' }); next(); }
function validId(id) { return /^[A-Za-z0-9_-]{10,200}$/.test(id); }
function extension(mime) { return mime === 'image/jpeg' ? 'jpg' : mime.slice(6); }
function safeCarouselLink(value) {
  const link = String(value || '').trim();
  if (!link) return null;
  if (link.startsWith('/') && !link.startsWith('//')) return link.slice(0, 500);
  try {
    const parsed = new URL(link);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.toString().slice(0, 500) : null;
  } catch {
    return null;
  }
}
async function readMapping() { const bytes = await readStoredFile('covers.json'); return bytes ? JSON.parse(bytes.toString('utf8')) : {}; }
async function writeMapping(mapping) { await writeStoredFile('covers.json', `${JSON.stringify(mapping, null, 2)}\n`, 'Update Shivti cover mappings'); }
const defaultContent = {
  settings: { homepageSections: ['announcement', 'featuredRabbis', 'featuredShiurim', 'newThisWeek', 'trending', 'categories', 'playlists', 'radio', 'advertisements'] },
  categories: [],
  rabbis: [],
  recordings: {},
  playlists: [],
  stations: [{ id: 'general', name: 'General', category: null, recordingIds: [] }],
  advertisements: [],
  sponsoredContent: [],
  announcements: [],
  collections: [],
  carousel: [],
  contributors: [],
};
async function readContent() { const bytes = await readStoredFile('content.json'); return bytes ? { ...defaultContent, ...JSON.parse(bytes.toString('utf8')) } : { ...defaultContent }; }
async function writeContentRaw(content) { await writeStoredFile('content.json', `${JSON.stringify(content, null, 2)}\n`, 'Update Shivti CMS content'); categorySnapshot=null; if (hotlineCatalogCache) hotlineCatalogCache.expiresAt = 0; }
function enqueueContentMutation(operation) {
  const result = contentMutationTail.then(operation, operation);
  contentMutationTail = result.catch(() => {});
  return result;
}
async function writeContent(content) { return enqueueContentMutation(() => writeContentRaw(content)); }
async function mutateContent(mutator) {
  return enqueueContentMutation(async () => {
    const content = await readContent();
    const result = await mutator(content);
    await writeContentRaw(content);
    return result;
  });
}
function analyticsDate() { return currentDateInTimeZone(recordingTimeZone); }
function visitorDigest(visitorId) {
  return crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET || 'shivti-analytics').update(visitorId).digest('hex');
}
async function readAnalytics() {
  const bytes = await readStoredFile(analyticsPath);
  if (!bytes) return { days: {} };
  try {
    const parsed = JSON.parse(bytes.toString('utf8'));
    return parsed && typeof parsed === 'object' && parsed.days && typeof parsed.days === 'object' ? parsed : { days: {} };
  } catch (error) {
    console.error('analytics storage parse failed', error.message);
    return { days: {} };
  }
}
async function recordPageView(visitorId, pagePath, eventId) {
  const result = analyticsMutationTail.then(async () => {
    const analytics = await readAnalytics();
    const date = analyticsDate();
    const day = analytics.days[date] || { pageViews: 0, visitors: {}, events: {} };
    day.visitors = day.visitors && typeof day.visitors === 'object' ? day.visitors : {};
    day.events = day.events && typeof day.events === 'object' ? day.events : {};
    const digest = visitorDigest(visitorId);
    const eventKey = `${digest}:${eventId}`;
    if (!day.events[eventKey]) {
      day.events[eventKey] = String(pagePath || '/').slice(0, 200);
      day.pageViews = Number(day.pageViews || 0) + 1;
    }
    const visitTime = new Date().toISOString();
    const existingVisitor = day.visitors[digest];
    day.visitors[digest] = {
      firstVisitAt: existingVisitor && typeof existingVisitor === 'object' ? existingVisitor.firstVisitAt || visitTime : visitTime,
      lastVisitAt: visitTime,
    };
    analytics.days[date] = day;
    const cutoff = Date.now() - 180 * 24 * 60 * 60 * 1000;
    for (const [dayDate, value] of Object.entries(analytics.days)) {
      if (Date.parse(`${dayDate}T00:00:00Z`) < cutoff) delete analytics.days[dayDate];
      else if (value.events && Object.keys(value.events).length > 2000) {
        value.events = Object.fromEntries(Object.entries(value.events).slice(-2000));
      }
    }
    await writeStoredFile(analyticsPath, `${JSON.stringify(analytics)}\n`, 'Record Shivti anonymous page analytics');
    return { date, pageViews: day.pageViews, uniqueVisitors: Object.keys(day.visitors).length };
  }, () => recordPageView(visitorId, pagePath, eventId));
  analyticsMutationTail = result.catch(() => {});
  return result;
}
function summarizeAnalytics(analytics) {
  return Object.entries(analytics.days || {}).sort(([left], [right]) => right.localeCompare(left)).map(([date, day]) => ({
    date,
    uniqueVisitors: Object.keys(day.visitors || {}).length,
    pageViews: Number(day.pageViews || 0),
    firstVisits: Object.entries(day.visitors || {})
      .map(([visitor, value]) => ({
        visitor: visitor.slice(0, 8),
        firstVisitAt: value && typeof value === 'object' ? value.firstVisitAt || null : null,
      }))
      .filter((visit) => visit.firstVisitAt)
      .sort((left, right) => left.firstVisitAt.localeCompare(right.firstVisitAt)),
  }));
}
function isActive(item, now = Date.now()) { return item?.enabled !== false && (!item.startDate || Date.parse(item.startDate) <= now) && (!item.endDate || Date.parse(item.endDate) >= now); }
function asFiniteNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return parsed;
}
function normalizeShiurStartMetadata(recording = {}) {
  const startSeconds = asFiniteNumber(recording.shiurStartSeconds, null);
  const confidence = asFiniteNumber(recording.shiurStartConfidence, null);
  const normalizedStart = startSeconds === null || startSeconds < 0 ? null : Number(startSeconds.toFixed(2));
  const normalizedConfidence = confidence === null ? null : Math.max(0, Math.min(1, Number(confidence.toFixed(2))));
  return {
    shiurStartSeconds: normalizedStart,
    shiurStartSource: recording.shiurStartSource === 'manual' ? 'manual' : (normalizedStart !== null ? 'automatic' : null),
    shiurStartConfidence: normalizedConfidence,
    shiurSkipEnabled: recording.shiurSkipEnabled === false ? false : normalizedStart !== null,
  };
}
async function detectSpeechStartFromAudioFile(filePath) {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';
  try {
    const probeResult = await runCommand(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath], { timeout: 15000 });
    const durationSeconds = Number.parseFloat((probeResult.stdout || '').trim());
    const analysisWindow = Number.isFinite(durationSeconds) && durationSeconds > 0 ? Math.min(durationSeconds, 120) : 120;
    let stderr;
    try {
      ({ stderr } = await runCommand(ffmpeg, ['-hide_banner', '-nostats', '-threads', '1', '-filter_threads', '1', '-i', filePath, '-t', String(analysisWindow), '-map', '0:a:0', '-vn', '-af', 'silencedetect=noise=-30dB:d=0.5', '-f', 'null', '-'], { maxBuffer: 1024 * 1024, timeout: 20000 }));
    } catch (error) {
      stderr = error.stderr || '';
      if (!/silence_(?:start|end)|time=/.test(stderr)) return null;
    }
    const silenceStarts = [...stderr.matchAll(/silence_start: ([0-9.]+)/g)].map((match) => Number(match[1])).filter(Number.isFinite);
    const silenceEnds = [...stderr.matchAll(/silence_end: ([0-9.]+)/g)].map((match) => Number(match[1])).filter(Number.isFinite);
    const initialSilenceEnd = silenceStarts.some((value) => value <= 0.25)
      ? silenceEnds.find((value) => value > 0.25 && value < analysisWindow)
      : null;

    // This is silence/energy based speech-start detection, not speaker recognition.
    const startSeconds = initialSilenceEnd === undefined || initialSilenceEnd === null ? 0 : Number(initialSilenceEnd.toFixed(2));
    return {
      startSeconds,
      durationSeconds: Number.isFinite(durationSeconds) && durationSeconds > 0 ? Number(durationSeconds.toFixed(2)) : null,
      confidence: startSeconds > 0 ? 0.7 : 0.6,
      source: 'automatic',
      valid: true,
    };
  } catch {
    return null;
  }
}
async function hydrateRecordingAnalysis(content, file) {
  const existing = content.recordings[file.id] || {};
  const hasDuration = asFiniteNumber(existing.durationSeconds, null) !== null || Boolean(file.videoMediaMetadata?.durationMillis);
  const hasStart = Object.prototype.hasOwnProperty.call(existing, 'shiurStartSeconds') && existing.shiurStartSeconds !== null && existing.shiurStartSeconds !== undefined;
  const needsStart = existing.shiurSkipEnabled !== false && !hasStart;
  const needsDuration = !hasDuration;
  if (!needsStart && !needsDuration) return;
  // Avoid repeatedly re-downloading/probing the same file every discovery cycle.
  const recentlyProbed = existing.durationProbedAt && Date.now() - Date.parse(existing.durationProbedAt) < durationProbeCooldownMs;
  if (recentlyProbed) return;
  const tempPath = path.join(dataDirectory, `analysis-${file.id}.tmp`);
  try {
    await fsp.mkdir(dataDirectory, { recursive: true });
    const drive = await getDrive();
    const response = await drive.files.get({ fileId: file.id, alt: 'media', supportsAllDrives: false }, { responseType: 'stream' });
    await writeStreamToFile(response.data, tempPath);
    const analysis = await detectSpeechStartFromAudioFile(tempPath);
    const next = {
      ...existing,
      durationSeconds: asFiniteNumber(existing.durationSeconds, analysis?.durationSeconds ?? null),
      durationSource: analysis?.durationSeconds && !hasDuration ? 'ffprobe' : existing.durationSource,
      durationProbedAt: new Date().toISOString(),
      ...(needsStart && analysis?.valid ? {
        shiurStartSeconds: analysis.startSeconds > 0 ? Number(analysis.startSeconds.toFixed(2)) : null,
        shiurStartSource: 'automatic',
        shiurStartConfidence: analysis.startSeconds > 0 ? Number(Math.max(0, Math.min(1, analysis.confidence || 0.7)).toFixed(2)) : null,
        shiurSkipEnabled: analysis.startSeconds > 0,
      } : {}),
      updatedAt: new Date().toISOString(),
    };
    await mutateContent((latestContent) => {
      latestContent.recordings[file.id] = { ...latestContent.recordings[file.id], ...next };
    });
  } catch (error) {
    console.error('automatic shiur analysis skipped', safeErrorCode(error), error?.message || 'unknown');
    await mutateContent((latestContent) => {
      latestContent.recordings[file.id] = { ...latestContent.recordings[file.id], ...existing, durationProbedAt: new Date().toISOString() };
    }).catch(() => {});
  } finally {
    await fsp.unlink(tempPath).catch(() => {});
  }
}
function recordingMetadata(content, file) {
  const saved = content.recordings[file.id] || {};
  const publicSaved = Object.fromEntries(Object.entries(saved).filter(([key]) => key !== 'createdTime' && key !== 'modifiedTime'));
  const metadata = normalizeShiurStartMetadata(saved);
  const recordingDate = recordingDateForFile(file, recordingTimeZone, hebcalIsrael);
  return {
    ...publicSaved,
    description: canonicalRabbiName(saved.description),
    id: file.id,
    title: canonicalRabbiName(displayRecordingTitle(saved.title, recordingTimeZone, hebcalIsrael, file.name, recordingDate.recordedDateLabel)),
    rabbiName: canonicalRabbiName(saved.rabbiName),
    name: canonicalRabbiName(file.name),
    mimeType: file.mimeType,
    size: file.size ? Number(file.size) : null,
    durationSeconds: asFiniteNumber(saved.durationSeconds, file.videoMediaMetadata?.durationMillis ? Number(file.videoMediaMetadata.durationMillis) / 1000 : null),
    ...recordingDate,
    modifiedTime: file.modifiedTime || null,
    createdTime: file.createdTime || null,
    streamUrl: `/api/recordings/${encodeURIComponent(file.id)}`,
    ...metadata,
  };
}
// Topic memberships supplement the primary category and never modify Drive or admin data.
const { parshaNames, holidayNames, hasParshaTitleMatch: topicParshaMatch } = require('./home-calendar');
const { matchesHolidayRecording: topicHolidayMatch } = require('./holiday-matching');
function topicTree(base) {
  const all = [...base], rules = new Map();
  const key = s => String(s).trim().toLowerCase();
  function node(name, parentId, same, order) {
    const found = all.find(c => (c.parentId || null) === parentId && same(c.name));
    if (found) return found;
    const id = 'topic-' + (parentId || 'root') + '-' + key(name).replace(/[^a-z0-9]+/g,'-');
    const added = { id, name, parentId, enabled:true, sortOrder:order, folderIds:[] };
    all.push(added);
    return added;
  }
  for (const [label,names] of [['Holidays',holidayNames],['Parsha',parshaNames]]) {
    const parent = node(label,null,n => key(n) === key(label),99);
    if (parent.enabled === false) continue;
    names.forEach((name,index) => {
      const holiday = label === 'Holidays';
      const matches = title => holiday ? topicHolidayMatch({title},name) : topicParshaMatch({title},[name]);
      const child = node(name.replace(/\b\w/g,c=>c.toUpperCase()),parent.id,n=>key(n)===key(name)||matches(n),index);
      if (child.enabled !== false) rules.set(child.id,{matches,holiday,name});
    });
  }
  return {all,rules};
}

function importedMetadata(content, recordings, includeHidden = false) {
  return recordings.map(recording => {
    const saved = content.recordings?.[recording.id] || {};
    const category = findCategoryForFolderPath(content.categories || [], recording.folderPath, saved.categoryId)
      || (recording.source === 'lakewood' ? topicTree(content.categories || []).all.find(item => item.enabled !== false && /^chanukah$/i.test(item.name)) : null);
    return { ...recording, ...saved, title: saved.title || recording.title,
      rabbiId: saved.rabbiId || recording.rabbiId,
      rabbiName: saved.rabbiName || recording.rabbiName,
      categoryId: category?.id || recording.categoryId,
      category: category?.name || saved.category || recording.category,
      categoryPath: category ? getCategoryPath(content.categories, category.id).map(({id,name})=>({id,name})) : recording.categoryPath };
  }).filter(r => (includeHidden || r.visible !== false) && !content.rabbis.some(b=>b.id===r.rabbiId && b.enabled===false));
}

function topicMembership(recording, rule, shmuz) {
  if (rule.holiday) return topicHolidayMatch(recording, rule.name);
  const parshaFolder = recording.folderPath?.some(folder => /^(parsha|parshas|parashah|פרשה)$/i.test(folder.name));
  return (shmuz.has(recording.categoryId) || parshaFolder) &&
    [recording.title, recording.name, ...(parshaFolder ? recording.folderPath.map(f=>f.name) : [])].some(title=>title && rule.matches(title));
}

function buildHome(content, files, covers, folders = [], externalRecordings = [], includeHidden = false) {
  const driveIds = new Set(files.map((file) => String(file.id)));
  const additionalRecordings = externalRecordings.filter((recording) => !driveIds.has(String(recording.id))
    && !content.rabbis.some((rabbi) => rabbi.id === recording.rabbiId && rabbi.enabled === false));
  const externalRecordingIds = new Set(additionalRecordings.map((recording) => String(recording.id)));
  const rabbis = mergeRabbis(content, folders).filter((rabbi) => rabbi.enabled !== false);
  const rabbiById = new Map(rabbis.map((rabbi) => [rabbi.id, rabbi]));
  const recordings = applyRabbiArtwork([...files.map((file) => {
    const saved = content.recordings[file.id] || {};
    const folderContext = file._folderContext || null;
    const rabbi = rabbiById.get(saved.rabbiId || null) || (folders.length && saved.rabbiId ? undefined : undefined);
    const inferredRabbi = folders.find((folder) => folder.id === saved.rabbiId || folder.name === saved.rabbiName) || folderContext;
    const recording = recordingMetadata(content, file);
    const resolvedRabbi = rabbi
      || (saved.rabbiId ? rabbiById.get(saved.rabbiId) : null)
      || (inferredRabbi ? rabbiById.get(inferredRabbi.id) : null)
      || (folders.length === 1 ? folders[0] : null)
      || folderContext;
    const matchedCategory = findCategoryForFolderPath(content.categories, [
      ...(Array.isArray(file._folderPath) ? file._folderPath : []),
      ...(folderContext ? [folderContext] : []),
    ], saved.categoryId);
    return {
      ...recording,
      rabbiName: canonicalRabbiName(recording.rabbiName || saved.rabbiName || resolvedRabbi?.name || null),
      rabbiId: recording.rabbiId || saved.rabbiId || resolvedRabbi?.id || null,
      categoryId: recording.categoryId || saved.categoryId || matchedCategory?.id || null,
      category: (recording.categoryId || saved.categoryId) && content.categories.some((category) => category.id === (recording.categoryId || saved.categoryId))
        ? content.categories.find((category) => category.id === (recording.categoryId || saved.categoryId))?.name || null
        : recording.category || saved.category || matchedCategory?.name || null,
      categoryPath: (() => {
        const id = recording.categoryId || saved.categoryId || matchedCategory?.id;
        return id ? getCategoryPath(content.categories, id).map((category) => ({ id: category.id, name: category.name })) : [];
      })(),
      // Keep recording artwork distinct so a Rabbi photo is only used as a fallback.
      coverUrl: content.recordings[recording.id]?.coverUrl || covers[recording.id]?.coverUrl || null,
      rabbiPhotoUrl: resolvedRabbi?.photoUrl || null,
      folderPath: Array.isArray(file._folderPath) ? file._folderPath.map((folder) => ({ id: folder.id, name: canonicalRabbiName(folder.name) })) : [],
    };
  }), ...importedMetadata(content, additionalRecordings, includeHidden)].filter((recording) => includeHidden || recording.visible !== false), rabbis).sort(newestRecordingFirst);
  for (const recording of recordings) Object.assign(recording, hotlineDirectory.decorate(recording));
  const byId = new Map(recordings.map((recording) => [recording.id, recording]));
  const pick = (predicate, limit = 12) => recordings.filter(predicate).sort((a, b) => (b.sortOrder || 0) - (a.sortOrder || 0) || newestRecordingFirst(a, b)).slice(0, limit);
  const adminFeaturedIds = recordings.filter((recording) => recording.featured).map((recording) => recording.id);
  const dateFeaturedShiurim = getDateAwareFeaturedRecordings(recordings, [], new Date(), recordingTimeZone, true).filter((recording) => hasDisplayableRecordingTitle(recording.title));
  const featuredShiurim = getHomepageFeaturedRecordings(recordings, adminFeaturedIds, new Date(), recordingTimeZone);
  const thisWeekParsha = getThisWeekParsha(new Date(), recordingTimeZone, hebcalIsrael);
  const weeklyCategoryId = getWeeklyParshaSourceCategoryId(content.categories, content.settings);
  const weeklyCategoryIds = weeklyCategoryId ? getDescendantCategoryIds(content.categories, weeklyCategoryId) : new Set();
  const thisWeekParshaRecordings = getRecordingsForThisWeekParsha(recordings.filter((recording) => weeklyCategoryIds.has(recording.categoryId) || externalRecordingIds.has(String(recording.id))), thisWeekParsha);
  const week = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const activeAnnouncements = content.announcements.filter((item) => isActive(item));
  return { settings: content.settings, rabbis, categories: topicTree(content.categories).all.filter((item) => item.enabled !== false).sort(compareCategories), recordings, featuredShiurim, dateFeaturedShiurim, holidayShelves: getHolidayShelves(recordings, new Date(), recordingTimeZone, hebcalIsrael), thisWeekParsha, nextParshaChangeAt: getNextParshaChange(new Date(), recordingTimeZone), thisWeekParshaName: thisWeekParsha?.length ? `Parshas ${thisWeekParsha.join('-')}` : null, thisWeekParshaRecordings, newThisWeek: pick((recording) => recording.new || (recording.recordedAt && Date.parse(recording.recordedAt) >= week)), trending: recordings.filter((recording) => recording.trending).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)).slice(0, 12), playlists: content.playlists.filter((item) => isActive(item)), stations: content.stations.filter((item) => isActive(item)), advertisements: content.advertisements.filter((item) => isActive(item)).sort((a, b) => (b.priority || 0) - (a.priority || 0)), sponsoredContent: content.sponsoredContent.filter((item) => isActive(item)), announcements: activeAnnouncements, collections: content.collections.filter((item) => isActive(item)), carousel: buildCarousel(content, recordings), _recordingIndex: Object.fromEntries([...byId].map(([id, recording]) => [id, recording])), };
}

function buildCarousel(content, recordings) {
  const byId = new Map(recordings.map((recording) => [recording.id, recording]));
  const manual = (content.carousel || []).filter((item) => item.enabled !== false).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  const fromManual = manual.map((item) => {
    const recording = item.recordingId ? byId.get(item.recordingId) : null;
    return {
      id: item.id,
      kind: item.kind || (recording ? 'recording' : 'custom'),
      title: canonicalRabbiName(item.title || (recording ? normalizeRecordingTitleForCarousel(recording) : 'Shivti')),
      subtitle: canonicalRabbiName(item.subtitle || recording?.rabbiName || ''),
      coverUrl: item.coverUrl || (item.imageFile ? `/api/carousel/${encodeURIComponent(item.id)}/image` : null) || recording?.coverUrl || recording?.rabbiPhotoUrl || null,
      altText: item.altText || item.title || 'Shivti',
      recordingId: item.recordingId || null,
      countdownAt: item.countdownAt || null,
      link: item.link || (recording ? `/recordings/${recording.id}` : null),
    };
  });
  return fromManual.filter((item) => item.coverUrl || item.recordingId);
}
function collectionCatalog(content, recordings) {
  const explicit = (content.collections || []).filter((item) => isActive(item));
  const existingIds = new Set(explicit.map((item) => item.id));
  const derived = [
    ['parsha', 'Parsha', ['parsha', 'parshas']],
    ['halacha', 'Halacha', ['halacha', 'halakha', 'shulchan']],
    ['emunah', 'Emunah', ['emunah', 'hashkafa', 'faith']],
    ['holidays', 'Holidays', ['rosh hashanah', 'yom kippur', 'sukkot', 'pesach', 'purim', 'chanukah', 'holiday']],
  ].filter(([id]) => !existingIds.has(id)).map(([id, title, terms]) => ({ id: `derived-${id}`, title, description: `${title} recordings`, recordingIds: recordings.filter((recording) => terms.some((term) => `${recording.title || ''} ${recording.description || ''} ${recording.keywords || ''} ${recording.tags || ''} ${recording.category || ''}`.toLowerCase().includes(term))).map((recording) => recording.id), derived: true })).filter((item) => item.recordingIds.length);
  return [...explicit, ...derived].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || String(a.title || a.name).localeCompare(String(b.title || b.name)));
}
function normalizeRecordingTitleForCarousel(recording) { return recording.title || recording.name || 'Shivti'; }

function publicRabbi(rabbi) { return { hotlineId: hotlineDirectory.rabbiCode(rabbi), id: rabbi.id, name: rabbi.name, description: rabbi.description || '', biography: rabbi.biography || '', photoUrl: rabbiArtworkUrl(rabbi), featured: Boolean(rabbi.featured), enabled: rabbi.enabled !== false, sortOrder: Number(rabbi.sortOrder || 0) }; }
function publicCategory(category) { return { id: category.id, name: category.name, description: category.description || '', imageUrl: category.imageUrl || null, parentId: category.parentId || null, enabled: category.enabled !== false, sortOrder: Number(category.sortOrder || 0), folderIds: Array.isArray(category.folderIds) ? category.folderIds : [], calendarDate: category.calendarDate || null, calendarTime: category.calendarTime || null, timeZone: category.timeZone || recordingTimeZone }; }
function currentDateInTimeZone(timeZone) { const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value])); return `${parts.year}-${parts.month}-${parts.day}`; }
function newContentId(prefix) { return `${prefix}_${crypto.randomUUID()}`; }
function findEntity(items, id) { return items.find((item) => item.id === id); }
function timeFrameToleranceMinutes() { return 1; }
function findTimeFrameRecordings(recordings, targetMinutes) {
  const toleranceMinutes = timeFrameToleranceMinutes(targetMinutes);
  const targetSeconds = targetMinutes * 60;
  const maximumDistance = toleranceMinutes * 60;
  return recordings
    .filter((recording) => Number.isFinite(Number(recording.durationSeconds)) && Number(recording.durationSeconds) > 0)
    .map((recording) => ({ recording, distance: Math.abs(Number(recording.durationSeconds) - targetSeconds) }))
    .filter((candidate) => candidate.distance <= maximumDistance)
    .sort((a, b) => a.distance - b.distance || newestRecordingFirst(a.recording, b.recording))
    .slice(0, 24)
    .map(({ recording }) => recording);
}
function ensureDiscoveredRabbi(content, folder) {
  let rabbi = findEntity(content.rabbis, folder.id);
  if (rabbi) return rabbi;
  rabbi = { ...toRabbiFromFolder(folder), ...([breitowitzProfile, kestenbaumProfile].find((profile) => profile.id === folder.id) || {}), id: folder.id, createdAt: new Date().toISOString() };
  content.rabbis.push(rabbi);
  return rabbi;
}

async function buildHomeSummary() {
  const [content, covers, discovery] = await Promise.all([readContent(), readMapping(), getRecordingDiscovery()]);
  const files = discovery.entries.map(({ file, folder, folderPath }) => ({
    ...file,
    _folderContext: folder,
    _folderPath: folderPath,
  }));
  const home = buildHome(content, files, covers, discovery.rootContents.folders, await getTorahAnytimeRecordings());
  const { _recordingIndex, ...publicHome } = home;
  return {
    ...publicHome,
    folders: discovery.rootContents.folders.map((folder) => publicFolder(folder, folderId)),
  };
}

app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));
app.use(express.static(path.join(__dirname, '../public'), { index: false }));
app.get('/api/written-shiur/:code/download', require('./written-pdf-download').createWrittenPdfDownload());

const { addWrittenEditRoutes } = require('./written-edit-routes');
const { createLightWrittenPdf } = require('./lightweight-written-pdf.cjs');
const renderCurrentWrittenPdf = createLightWrittenPdf();
const writtenPdfLogo = fs.readFileSync(path.join(__dirname,'written-pdf-shivti-logo.png'));
const writtenPdfPortraitCache=new Map();
let writtenPortraitPending=null;
async function writtenPdfPortrait(rabbiId,bytes) {
  const key=crypto.createHash('sha256').update(bytes).digest('hex');
  if(writtenPdfPortraitCache.has(key))return writtenPdfPortraitCache.get(key);
  if(writtenPortraitPending)return writtenPortraitPending.key===key?writtenPortraitPending.promise:null;
  const promise=rabbiJpeg(rabbiId,bytes,{thumbnail:true}).then(result=>{
    if(result.length>450000||result[0]!==0xff||result[1]!==0xd8)return null;
    setBoundedCache(writtenPdfPortraitCache,key,result,12);
    return result;
  }).catch(()=>null).finally(()=>{if(writtenPortraitPending?.promise===promise)writtenPortraitPending=null;});
  writtenPortraitPending={key,promise};
  return promise;
}
async function publicWrittenRecording(id) {
  const catalog = hotlineCatalogCache?.value || await withDeadline(getHotlineCatalog(), 4500);
  const recording = catalog.recordingsById?.get(id);
  if (!recording) throw Object.assign(new Error('Written Shiur not available'), { status: 404 });
  return recording;
}
async function getWrittenPublicationMeta(id) {
  const recording=await publicWrittenRecording(id);
  const folders = (recording.folderPath || []).map(x => x?.name).filter(x => typeof x === 'string').slice(-2);
  const code = String(recording.hotlineId || '').trim();
  let portraitBytes;
  const rabbiId = recording.rabbiId;
  if (typeof rabbiId === 'string' && validId(rabbiId)) {
    for (const ext of ['jpg','png','webp']) {
      const b = await readStoredFile(`rabbis/${rabbiId}.${ext}`).catch(()=>null);
      const mime=ext==='jpg'?'image/jpeg':'image/'+ext;
      if (b && b.length > 0 && b.length <= 3*1024*1024 && isValidImage(b,mime)) {
        portraitBytes=await writtenPdfPortrait(rabbiId,b);
        if(portraitBytes)break;
      }
    }
  }
  return { rabbi: recording.rabbiName || '', series: folders.join(' · '), logo: writtenPdfLogo, portrait: portraitBytes,
    hotline: /^\d{4,32}$/.test(code) ? { shiurId: code, verified: true } : undefined };
}
async function writeWrittenRevision(file,bytes,message,options) {
  if (githubContentsEnabled) return writeStoredFile(file,bytes,message,options);
  const dst = storagePath(dataDirectory,file);
  const current = await fsp.readFile(dst).catch(e=>{if(e.code==='ENOENT')return null;throw e});
  const expected=options.expectedBytes;
  if(current===null?expected!==null:!expected||!current.equals(expected))throw storageError('Written Shiur changed',409);
  await fsp.mkdir(path.dirname(dst),{recursive:true});
  const temp=dst+'.'+crypto.randomUUID()+'.tmp';
  try {
    await fsp.writeFile(temp,bytes,{flag:'wx',mode:0o600});
    await fsp.rename(temp,dst);
    cacheStoredFile(file,bytes);
  } finally {
    await fsp.unlink(temp).catch(()=>{});
  }
}
addWrittenEditRoutes(app,{
  requireAdmin,
  read:readStoredFile,
  write:writeWrittenRevision,
  metadata:getWrittenPublicationMeta,
  checkPublic:publicWrittenRecording,
  renderPdf:renderCurrentWrittenPdf,
  html:async(data,lang)=> (await import('./written-shiur-print.mjs')).renderWrittenShiur(data,lang,{logoPath:'about:blank'}),
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxImageBytes } });

let hotlineCatalogCache = null;
let hotlineCatalogPromise = null;
function hotlineBaseUrl() {
  return String(process.env.HOTLINE_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
}
function hotlineWebhookUrl(kind, req) {
  const configured = kind === 'voice'
    ? process.env.SIGNALWIRE_VOICE_WEBHOOK_URL
    : kind === 'status' ? `${hotlineBaseUrl()}/api/hotline/status` : process.env.SIGNALWIRE_GATHER_WEBHOOK_URL;
  if (!configured) return null;
  return exactWebhookUrl(configured, req.originalUrl);
}
function hotlineSecret() {
  return String(process.env.HOTLINE_STATE_SECRET || process.env.SIGNALWIRE_SIGNING_KEY || '').trim();
}
function hotlineRequestIsValid(req) {
  const kind = req.path.split('/').at(-1);
  const url = hotlineWebhookUrl(kind, req);
  return isHotlineEnabled()
    && Boolean(url)
    && verifySignalWireSignature({
      signature: req.get('x-signalwire-signature') || req.get('x-twilio-signature'),
      signingKey: process.env.SIGNALWIRE_SIGNING_KEY,
      url,
      params: req.body || {},
    });
}
const hotlineDiagnostics = {
  catalogWaits: 0, signatureFailures: 0, audioFailures: 0,
  completions: 0, completionBookmarks: 0, providerCallFailures: 0, timings: {},
};
function recordHotlineTiming(stage, started, slowMs) {
  const elapsed = Math.round(performance.now() - started);
  const timing = hotlineDiagnostics.timings[stage] ||= { count: 0, totalMs: 0, maxMs: 0, slowCount: 0 };
  timing.count += 1;
  timing.totalMs += elapsed;
  timing.maxMs = Math.max(timing.maxMs, elapsed);
  if (elapsed >= slowMs) {
    timing.slowCount += 1;
    console.warn('slow hotline stage', { stage, elapsedMs: elapsed });
  }
}
const hotlineAudioCache = createHotlineAudioCache(path.join(dataDirectory, 'hotline-audio'), { indexedPlayback: true });
// Render's existing persistent disk is mounted here. A missing mount simply
// leaves the optional prepared library empty.
const hotlinePreparedAudio = createPreparedAudio('/var/data/hotline-prepared');
const hotlineFallbackAudio = unavailableAudio();
const hotlineDirectory = createHotlineDirectory({ read: readStoredFile, write: writeStoredFile });
const hotlineShiurNumbers = createShiurNumbers({ read: readStoredFile, write: writeStoredFile });
const hotlineMonitor = createHotlineMonitor({ read: readStoredFile, write: writeStoredFile });
async function getHotlineCatalog() {
  if (hotlineCatalogCache && hotlineCatalogCache.expiresAt > Date.now()
    && hotlineCatalogCache.externalRecordings === torahAnytimeCache?.recordings) return hotlineCatalogCache.value;
  if (hotlineCatalogPromise) return hotlineCatalogPromise;
  const externalCatalog = withDeadline(getTorahAnytimeRecordings(), 1500)
    .catch(() => torahAnytimeCache?.recordings);
  const source = Promise.all([readContent(), getRecordingDiscovery(), externalCatalog,
    listDriveContents(process.env.TORAHANYTIME_RABBI_FOLDER_ID || '1AtA-Pol_lcI_rObUeB1u-dYYgSW4fiwh').catch(() => ({ folders: [] })),
  ]).then(async ([content, discovery, externalRecordings, feiferContents]) => {
    const files = discovery.entries.map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath }));
    // Telephone menus need no artwork or cover downloads.
    const mappedExternalRecordings = mapTorahAnytimeYearFolders(externalRecordings || [], feiferContents.folders);
    const home = buildHome(content, files, {}, discovery.rootContents.folders, mappedExternalRecordings);
    const tree = topicTree(content.categories);
    const shmuz = new Set(content.categories.filter(c=>c.enabled!==false && /^shmuzin$/i.test(c.name.trim())).flatMap(c=>[...getDescendantCategoryIds(tree.all,c.id)]));
    for (const r of home.recordings) r.topicIds = [...tree.rules].filter(([,rule])=>topicMembership(r,rule,shmuz)).map(([id])=>id);
    await refreshHotlineDirectory();
    for (const recording of home.recordings) Object.assign(recording, hotlineDirectory.decorate(recording));
    const numbered = await withDeadline(hotlineShiurNumbers.assign(home.recordings), 1800).catch(() => home.recordings.map((recording) => ({ ...recording, shiurNumber: hotlineShiurNumbers.numberFor(recording.id) })));
    const value = normalizeCatalog({ recordings: numbered, featured: home.featuredShiurim, parsha: home.thisWeekParshaRecordings, categories: home.categories, holidays: home.holidayShelves });
    return { value, externalRecordings };
  });
  hotlineCatalogPromise = withDeadline(source, 30000).then(({ value, externalRecordings }) => {
    hotlineCatalogCache = { value, externalRecordings, loadedAt: Date.now(), expiresAt: Date.now() + (externalRecordings ? 5 * 60 * 1000 : 15 * 1000) };
    return value;
  }).finally(() => { hotlineCatalogPromise = null; });
  return hotlineCatalogPromise;
}
async function getHotlineCatalogForCall() {
  const refresh = getHotlineCatalog();
  if (hotlineCatalogCache?.value) {
    refresh.catch(() => {});
    for (const recording of hotlineCatalogCache.value.recordings) recording.shiurNumber ||= hotlineShiurNumbers.numberFor(recording.id);
    return hotlineCatalogCache.value;
  }
  return withDeadline(refresh, 350, 'Hotline library is loading');
}
const hotlineCallerLibrary = createCallerLibrary({
  audioStatus: (id) => hotlinePlaybackStatus.get(id),
  read: (file) => readStoredFile(file, { strict: true }),
  write: writeStoredFile,
  secret: hotlineSecret,
  log: () => { hotlineDiagnostics.libraryWriteFailures = (hotlineDiagnostics.libraryWriteFailures || 0) + 1; },
});
const hotlinePlaybackStatus = new Map();
function updateHotlinePlayback(id, status) {
  if (!id) return;
  const previous = hotlinePlaybackStatus.get(id);
  hotlinePlaybackStatus.set(id, {
    ...previous,
    ...status,
    startedAt: previous?.startedAt || status.startedAt,
  });
  if (hotlinePlaybackStatus.size > 1000) hotlinePlaybackStatus.delete(hotlinePlaybackStatus.keys().next().value);
}
const hotlineContacts = createHotlineContacts({
  read: (file) => readStoredFile(file, { strict: true }),
  write: writeStoredFile,
  secret: hotlineSecret,
});
app.post('/api/admin/hotline-contacts', requireAdmin, express.text({ type: ['text/plain', 'text/csv', 'text/tab-separated-values'], limit: '1mb' }), async (req, res) => {
  if (typeof req.body !== 'string') return res.status(400).json({ error: 'Upload a Google CSV or pasted contact table.' });
  try {
    res.set('Cache-Control', 'no-store').json(await hotlineContacts.importText(req.body));
  } catch (error) {
    const invalid = /Google CSV|incomplete quoted|No usable/.test(error.message);
    res.status(invalid ? 400 : 503).json({ error: invalid ? error.message : 'Unable to save contacts. Please retry.' });
  }
});
const hotlineStream = createHotlineStream({
  directory: path.join(dataDirectory, 'hotline-stream'),
  secret: hotlineSecret,
  decode: decodeToken,
  encode: require('./hotline').encodeToken,
  onPosition: (id, offsetSeconds, duration) => updateHotlinePlayback(id, {
    streaming: true, startedAt: Date.now(), offsetSeconds, duration,
  }),
});
let hotlineStreamEnabled = false;
const hotlineMenus = createHotlineMenu({
  warmAudio: token => {
    const source = decodeToken(token, hotlineSecret());
    if (source && !hotlinePreparedAudio.get(hotlineAudioCache.keyFor(source))) {
      hotlineAudioCache.open(source, openHotlineCacheSource).catch(() => {});
    }
  },
  offerStream: (token, callId, state) => {
    if (!hotlineStreamEnabled) return null;
    return hotlineStream.offer(hotlineAudioCache.keyFor(decodeToken(token, hotlineSecret())) + ':' + state.rate, callId, state);
  },
  takeStream: (id, callId) => hotlineStream.take(id, callId),
  getHolidayNames: (at) => getHolidayShelves([], new Date(at), recordingTimeZone, hebcalIsrael).map((holiday) => holiday.name),
  audioStatus: (id) => hotlinePlaybackStatus.get(id),
  onPlaybackIssue: (status, state) => console.warn('hotline playback did not finish', {
    shelf: state.list?.shelf?.kind || state.list?.kind, retry: state.retry || 0,
    recordingId: state.recordingId, playbackId: state.playbackId,
    offsetSeconds: state.offsetSeconds, rate: state.rate || 1,
    title: hotlineCatalogCache?.recordingsById?.get(state.recordingId)?.title,
    rabbi: hotlineCatalogCache?.recordingsById?.get(state.recordingId)?.rabbiName,
    audioError: status?.error, elapsedMs: status?.startedAt ? Date.now() - status.startedAt : null,
    duration: status?.duration, segmentEnd: status?.segmentEnd,
    media: !status ? 'not-requested' : status.failed ? 'failed' : status.startedAt ? 'started' : 'waiting',
  }),
  library: hotlineCallerLibrary,
  resolveHotlineId: (code) => hotlineDirectory.resolve(code),
  getCatalog: getHotlineCatalogForCall,
  secret: hotlineSecret,
  actionUrl: () => process.env.SIGNALWIRE_GATHER_WEBHOOK_URL,
  audioBaseUrl: hotlineBaseUrl,
  log: (event, error, context = {}) => { hotlineMonitor.note(event, context.recordingId || context.mode || 'catalog'); hotlineDiagnostics.catalogWaits += 1; hotlineDiagnostics.lastCatalogError = safeErrorCode(error); },
});
function hotlineResponse(res, body) {
  res.type('text/xml').set('Cache-Control', 'no-store').send(body);
}
function requireHotline(req, res, next) {
  if (!isHotlineEnabled()) return res.status(404).type('text/plain').send('Hotline is not configured');
  if (!hotlineRequestIsValid(req)) {
    hotlineDiagnostics.signatureFailures += 1;
    console.error('hotline signature rejected', { route: req.path });
    return res.status(403).type('text/plain').send('Forbidden');
  }
  next();
}
app.post('/api/hotline/voice', requireHotline, async (req, res) => {
  const started = performance.now();
  // Keep the greeting independent of catalog availability and bound the bookmark lookup.
  getHotlineCatalog().catch(() => {});
  let introUrl;
  try {
    const intro = introAudioUrlForCall(
      process.env.HOTLINE_INTRO_AUDIO_URL,
      process.env.HOTLINE_INTRO_AUDIO_URL_ALT,
      req.body?.CallSid,
      [process.env.HOTLINE_INTRO_AUDIO_URL_THIRD || `${hotlineBaseUrl()}/shivti-intro-third.mp3`],
    );
    if (intro) introUrl = `${hotlineBaseUrl()}/api/hotline/audio/${encodeURIComponent(audioTokenFor({ source: 'torahanytime', streamUrl: intro }, hotlineSecret()))}/audio.mp3`;
  } catch {}
  hotlineResponse(res, hotlineMenus.voice(String(req.body?.CallSid || ''), introUrl));
  recordHotlineTiming('answerWebhook', started, 500);
});
app.post('/api/hotline/gather', requireHotline, async (req, res) => {
  const started = performance.now();
  if (chavruta && req.body?.Digits === '*') {
    const token = String(req.query?.state || '');
    const state = token.length < 4096 ? decodeToken(token, hotlineSecret(), Date.now()) : null;
    if (state?.v === 2 && state.mode === 'main' && state.callId === String(req.body?.CallSid || '')) {
      return hotlineResponse(res, chavruta.pinPrompt());
    }
  }
  hotlineResponse(res, await hotlineMenus.respond({
    digit: req.body?.Digits,
    token: String(req.query?.state || ''),
    callId: String(req.body?.CallSid || ''),
    callerId: hotlineCallerLibrary.callerId(req.body?.From),
  }));
  recordHotlineTiming('keypadWebhook', started, 500);
});
app.post('/api/hotline/status', requireHotline, async (req, res) => {
  if (req.body?.CallStatus === 'failed') hotlineDiagnostics.providerCallFailures += 1;
  if (req.body?.CallStatus !== 'completed') return res.status(204).end();
  hotlineDiagnostics.completions += 1;
  hotlineDiagnostics.lastCompletionAt = new Date().toISOString();
  // SignalWire reports when the call was created, followed by the total call duration.
  const timestamp = Date.parse(req.body?.Timestamp);
  const duration = String(req.body?.CallDuration ?? '');
  const completedAt = Number.isFinite(timestamp) && /^\d{1,7}$/.test(duration)
    ? Math.min(timestamp + Number(duration) * 1000, Date.now()) : Date.now();
  try {
    const saved = await hotlineCallerLibrary.finish(
      hotlineCallerLibrary.callerId(req.body?.From),
      String(req.body?.CallSid || ''),
      completedAt,
    );
    if (saved) hotlineDiagnostics.completionBookmarks += 1;
    return res.status(204).end();
  } catch {
    hotlineDiagnostics.libraryWriteFailures = (hotlineDiagnostics.libraryWriteFailures || 0) + 1;
    return res.status(503).end();
  }
});
app.get('/api/hotline/health', (_req, res) => res.set('Cache-Control', 'no-store').json({ enabled: isHotlineEnabled(), ready: Boolean(hotlineCatalogCache), warming: Boolean(hotlineCatalogPromise), version: 41 }));
app.get('/api/admin/hotline-status', requireAdmin, (_req, res) => res.set('Cache-Control', 'no-store').json({
  ...hotlineDiagnostics, preparedAudio: hotlinePreparedAudio.status(), recurringFailures: hotlineMonitor.summary(), ready: Boolean(hotlineCatalogCache), warming: Boolean(hotlineCatalogPromise), loadedAt: hotlineCatalogCache?.loadedAt || null,
}));
async function hotlineCompatibleAudio(source, offset = 0, rate = 1, signal, prepared = false, clipSeconds = 0) {
  if (!prepared && !clipSeconds && !offset && rate === 1 && /^audio\/(?:mpeg|mp3|(?:x-)?wav|wave|(?:x-)?aiff|x-aifc|(?:x-)?gsm|ulaw)(?:;|$)/i.test(source.contentType)) return source;
  // MP4/M4A can place the audio index at the end. FFmpeg needs seekable input for those files.
  let inputPath = 'pipe:0';
  let temporaryDirectory;
  let seekableInput = /^(?:audio|video|application)\/(?:mp4|x-m4a|m4a)(?:;|$)/i.test(source.contentType);
  if (/^audio\/(?:x-)?aac(?:;|$)/i.test(source.contentType)) {
    const chunks = source.stream[Symbol.asyncIterator]();
    const first = await chunks.next();
    if (first.done) throw new Error('AAC source is empty');
    const rawAac = first.value.length >= 2 && first.value[0] === 0xff && (first.value[1] & 0xf6) === 0xf0;
    seekableInput = !rawAac;
    source.stream = Readable.from((async function* () {
      try {
        yield first.value;
        yield* { [Symbol.asyncIterator]: () => chunks };
      } finally {
        await chunks.return();
      }
    })(), { objectMode: false });
  }
  let rangeInput;
  if ((seekableInput || offset >= 30 && !/^audio\/(?:x-)?aac(?:;|$)/i.test(source.contentType)) && source.readRange && source.size > 0) {
    try {
      const timeout = AbortSignal.timeout(1000);
      const probe = await source.readRange(0, 0, signal ? AbortSignal.any([signal, timeout]) : timeout);
      probe.destroy();
      rangeInput = await seekableSource(source.size, source.readRange);
    } catch { /* A source without byte ranges can still be decoded sequentially. */ }
    if (rangeInput) {
      source.stream.destroy();
      inputPath = rangeInput.url;
      seekableInput = false;
    }
  }
  if (seekableInput) {
    temporaryDirectory = await fsp.mkdtemp(path.join(dataDirectory, 'hotline-source-'));
    inputPath = path.join(temporaryDirectory, 'source');
    let size = 0;
    const limit = new Transform({
      transform(chunk, _encoding, next) {
        size += chunk.length;
        if (size > 96 * 1024 * 1024) return next(new Error('Hotline source exceeds temporary storage limit'));
        next(null, chunk);
      },
    });
    try {
      const timeout = AbortSignal.timeout(90000);
      await pipeline(source.stream, limit, fs.createWriteStream(inputPath), { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      await fsp.rm(temporaryDirectory, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }
  const transcoder = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1',
    ...(rangeInput ? ['-protocol_whitelist', 'http,tcp', '-rw_timeout', '8000000'] : []),
    ...(rangeInput && offset ? ['-ss', String(offset)] : []), '-i', inputPath,
    ...(!rangeInput && offset ? ['-ss', String(offset)] : []),
    ...(rate !== 1 ? ['-af', `atempo=${rate}`] : []),
    ...(clipSeconds ? ['-t', String(clipSeconds / rate)] : []),
    '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-ac', '1', '-ar', '24000',
    '-c:a', 'libmp3lame', ...(prepared ? ['-compression_level', '7'] : []), '-b:a', prepared ? '32k' : '48k', '-f', 'mp3', 'pipe:1',
  ]);
  if (prepared && transcoder.pid) {
    try { require('node:os').setPriority(transcoder.pid, 10); } catch {}
  }
  const output = new PassThrough();
  transcoder.stderr.resume();
  transcoder.stdout.pipe(output, { end: false });
  transcoder.once('error', (error) => output.destroy(error));
  transcoder.stdout.once('error', (error) => output.destroy(error));
  transcoder.once('close', (code) => {
    if (code === 0) output.end();
    else output.destroy(new Error('Hotline audio conversion failed'));
  });
  if (rangeInput) {
    transcoder.stdin.end();
    transcoder.once('close', () => rangeInput.close());
  } else if (temporaryDirectory) {
    transcoder.stdin.end();
    transcoder.once('close', () => {
      fsp.rm(temporaryDirectory, { recursive: true, force: true }).catch(() => {});
    });
  } else {
    pipeline(source.stream, transcoder.stdin).catch((error) => {
      if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_PREMATURE_CLOSE' && !(clipSeconds && error.code === 'ECONNRESET')) output.destroy(error);
    });
  }
  output.once('close', () => {
    if (!output.readableEnded) transcoder.kill();
  });
  return { stream: output, contentType: 'audio/mpeg', size: null };
}

async function openHotlineAudioSource(token, signal, prepared = false) {
  if (token.kind === 'external') {
    const url = new URL(token.url);
    if (url.origin === hotlineBaseUrl() && ['/shivti-intro.mp3', '/shivti-intro-alt.mp3', '/shivti-intro-third.mp3'].includes(url.pathname)) {
      const filePath = path.join(__dirname, '../public', path.basename(url.pathname));
      const metadata = await fsp.stat(filePath);
      return { stream: fs.createReadStream(filePath), contentType: 'audio/mpeg', size: metadata.size };
    }
    const connection = new AbortController();
    const timer = setTimeout(() => connection.abort(), prepared ? 15000 : 8000);
    let response;
    try {
      response = await fetch(String(token.url), { signal: AbortSignal.any([signal, connection.signal]) });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok || !response.body || /text\/html|application\/json/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel().catch(() => {});
      throw new Error('Audio source unavailable');
    }
    return {
      readRange: response.headers.get('accept-ranges') === 'bytes' ? async (start, end, abort) => {
        const range = await fetch(String(token.url), { headers: { Range: `bytes=${start}-${end}` }, signal: abort });
        if (range.status !== 206 || !range.body || !range.headers.get('content-range')?.startsWith(`bytes ${start}-${end}/`)) {
          await range.body?.cancel();
          throw new Error('Source did not honor the audio byte range');
        }
        return Readable.fromWeb(range.body);
      } : undefined,
      stream: Readable.fromWeb(response.body),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      size: Number(response.headers.get('content-length')) || null,
    };
  }
  if (token.kind !== 'drive' || !validId(token.id)) throw new Error('Invalid audio source');
  const drive = await getDrive();
  const metadata = await getRecordingMetadata(drive, token.id, { signal, timeout: 10000 });
  const contentType = audioContentType(metadata);
  if (!contentType) throw new Error('Audio is unavailable');
  const response = await drive.files.get({ fileId: token.id, alt: 'media', supportsAllDrives: false }, { responseType: 'stream', timeout: prepared ? 120000 : 15000, signal });
  const extension = fileExtension(metadata.name);
  const sourceType = ['aac', 'm4a', 'm4b'].includes(extension)
    ? audioMimeTypesByExtension.get(extension) || 'audio/mp4' : contentType;
  const readRange = async (start, end, abort) => {
    const range = await drive.files.get({ fileId: token.id, alt: 'media', supportsAllDrives: false }, {
      responseType: 'stream', timeout: 10000, signal: abort, headers: { Range: `bytes=${start}-${end}` },
    });
    const contentRange = range.headers?.get?.('content-range') || range.headers?.['content-range'];
    if (range.status !== 206 || !contentRange?.startsWith(`bytes ${start}-${end}/`)) {
      range.data?.destroy?.();
      throw new Error('Drive did not honor the audio byte range');
    }
    return range.data;
  };
  return { stream: response.data, readRange, contentType: sourceType, size: Number(metadata.size) || null };
}
async function openHotlineCacheSource(source) {
  const controller = new AbortController();
  let upstream;
  try { upstream = await withDeadline(openHotlineAudioSource(source, controller.signal), 8500); }
  catch (error) { controller.abort(); throw error; }
  return hotlineCompatibleAudio(upstream);
}

async function streamHotlineLiveSeek(token, offset, res, onStart, rate, deadline, segmentEnd = 0) {
  if (hotlineSeeksInFlight >= 2) throw new Error('Audio seeking is busy. Please retry.');
  hotlineSeeksInFlight += 1;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  let audio;
  let contentLength;
  try {
    const prepare = async () => {
      const upstream = await openHotlineAudioSource(token, controller.signal);
      // TorahAnytime starts at second four. Keep the upstream connection and
      // discard only those frames, without a decoder, probe, or second download
      // on the critical path. Unrecognized audio still uses the media decoder.
      if (!segmentEnd && offset > 0 && offset <= 10 && rate === 1 && /^audio\/(?:mpeg|mp3)(?:;|$)/i.test(upstream.contentType)) {
        const chunks = upstream.stream[Symbol.asyncIterator]();
        const prefix = [];
        const index = createMp3Index();
        let length = 0;
        try {
          while (index.valid && length < 1024 * 1024) {
            const chunk = await chunks.next();
            if (chunk.done) break;
            prefix.push(chunk.value);
            length += chunk.value.length;
            index.append(chunk.value);
            const frame = index.position(offset);
            if (frame) {
              const head = Buffer.concat(prefix).subarray(frame.start);
              audio = Readable.from((async function* () {
                try { yield head; yield* { [Symbol.asyncIterator]: () => chunks }; }
                finally { await chunks.return?.(); }
              })(), { objectMode: false });
              if (upstream.size > frame.start) contentLength = upstream.size - frame.start;
              return;
            }
          }
          upstream.stream = Readable.from((async function* () {
            try { yield* prefix; yield* { [Symbol.asyncIterator]: () => chunks }; }
            finally { await chunks.return?.(); }
          })(), { objectMode: false });
        } catch (error) {
          await chunks.return?.();
          throw error;
        }
      }
      ({ stream: audio } = await hotlineCompatibleAudio(upstream, offset, rate, controller.signal, false, segmentEnd ? segmentEnd - offset : 0));
      if (controller.signal.aborted) { audio.destroy(); throw new Error('Live seek cancelled'); }
    };
    await withDeadline(prepare(), Math.max(1, deadline - performance.now()));
    let measure;
    if (segmentEnd && token.unknownDuration) {
      const index = createMp3Index();
      measure = new Transform({
        transform(chunk, _encoding, done) {
          index.append(chunk);
          done(null, chunk);
        },
        flush(done) {
          const end = offset + index.duration * rate;
          if (index.valid && index.duration > 0 && end < segmentEnd - 0.1) {
            updateHotlinePlayback(token.playbackId, { segmentEnd: undefined, duration: end });
          }
          done();
        },
      });
    }
    await streamContinuousHotlineAudio(audio, res, onStart, { offsetSeconds: offset, ...(segmentEnd ? { segmentEnd } : {}) }, Math.max(1, deadline - performance.now()), contentLength, measure);
  } finally {
    res.removeListener('close', cancel);
    cancel();
    audio?.destroy();
    hotlineSeeksInFlight -= 1;
  }
}

function hotlineAudioError(error) {
  const message = String(error?.message || '');
  if (/busy/i.test(message)) return 'capacity';
  if (/timed out|too long|did not start|still loading/i.test(message)) return 'timeout';
  if (/conversion/i.test(message)) return 'decoder';
  if (/source unavailable/i.test(message)) return 'source-unavailable';
  return error?.code === 'ENOSPC' ? 'disk-full' : safeErrorCode(error);
}

function hotlineAudioUnavailable(res) {
  if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
  res.status(200).set({ 'Cache-Control': 'no-store', 'Content-Type': 'audio/wav', 'Content-Length': String(hotlineFallbackAudio.length) }).end(hotlineFallbackAudio);
}
// Keep the signature outside the final path component so media loaders can infer the format from Content-Type.
app.get(['/api/hotline/audio/:token', '/api/hotline/audio/:token/audio', '/api/hotline/audio/:token/audio.mp3'], async (req, res) => {
  if (!isHotlineEnabled()) return res.status(404).end();
  const token = decodeToken(req.params.token, hotlineSecret());
  if (!token || !['drive', 'external'].includes(token.kind)) return res.status(404).end();
  const started = performance.now();
  const deadline = started + 10000;
  const offset = Math.max(0, Number(token.offsetSeconds) || 0);
  const rate = Number(token.rate || 1);
  if (![0.75, 1, 1.25, 1.5, 1.75, 2].includes(rate)) return res.status(404).end();
  const stage = token.playbackId ? offset ? 'seekFirstByte' : 'playFirstByte' : 'otherAudioFirstByte';
  const onStart = (audio = {}) => {
    if (req.method === 'HEAD') return;
    recordHotlineTiming(stage, started, 1000);
    updateHotlinePlayback(token.playbackId, { ...audio, startedAt: Date.now(), failed: false, preparing: false });
  };
  const unavailable = () => {
    if (req.method !== 'HEAD') updateHotlinePlayback(token.playbackId, { failed: true, failedAt: Date.now() });
    if (res.destroyed) return;
    hotlineAudioUnavailable(res);
  };
  const preparing = 'Hotline audio is still preparing';
  const prepareStream = entry => {
    if (hotlineStreamEnabled && token.playbackId && req.method !== 'HEAD') {
      hotlineStream.prepare(hotlineAudioCache.keyFor(token) + ':' + rate, entry, rate);
    }
  };
  try {
    const prepared = !token.originalSource && hotlinePreparedAudio.get(hotlineAudioCache.keyFor(token));
    if (prepared) {
      try {
        const { index } = prepared;
        if (rate === 1 && token.playbackId) {
          const from = offset ? index.position(offset, true) : { start: 0, offsetSeconds: 0 };
          const end = from.offsetSeconds + hotlineSegmentSeconds;
          const next = end + 1 < index.duration ? index.position(end) : null;
          return await streamCachedAudio(prepared, res, from.start, () => onStart({
            prepared: true, duration: index.duration, offsetSeconds: from.offsetSeconds,
            ...(next ? { segmentEnd: next.offsetSeconds } : {}),
          }), next ? next.start - 1 : prepared.size - 1);
        }
        const startPrepared = (audio) => onStart({ ...audio, prepared: true });
        const adjustedEnd = offset + hotlineSegmentSeconds * Math.min(rate, 1);
        if (offset || rate !== 1) {
          return await streamAudioFromOffset(prepared, offset, res, startPrepared, rate, deadline,
            token.playbackId && adjustedEnd + 1 < index.duration ? adjustedEnd : 0);
        }
        return await streamCachedAudio(prepared, res, 0, () => startPrepared({ duration: index.duration }));
      } catch (error) {
        if (res.headersSent || res.destroyed) throw error;
        // The source remains available if a prepared file was evicted during the request.
      }
    }
    // SignalWire may drop long whole-file plays. Limit cold starts as well so
    // a retry from the origin does not repeat the same oversized response.
    const segmentEnd = offset + hotlineSegmentSeconds * Math.min(rate, 1);
    if (token.playbackId && (token.unknownDuration || token.duration > segmentEnd + 1)) {
      const cached = await hotlineAudioCache.get(token);
      if (cached?.path) {
        prepareStream(cached);
        const duration = cached.index?.valid ? cached.index.duration : token.duration;
        return await streamAudioFromOffset(cached, offset, res, onStart, rate, deadline,
          duration > segmentEnd + 1 ? segmentEnd : 0);
      }
      // Build one shared seekable copy during playback, including bounded plays.
      // Subsequent skips reuse it instead of reopening the upstream recording.
      if (req.method !== 'HEAD') hotlineAudioCache.open(token, openHotlineCacheSource).then(prepareStream).catch(() => {});
      return await streamHotlineLiveSeek(token, offset, res, onStart, rate, deadline, segmentEnd);
    }
    const seek = offset || rate !== 1;
    if (seek) {
      if (rate === 1) {
        const torahAnytimeStart = token.kind === 'external' && offset === 4;
        const indexed = await hotlineAudioCache.atOffset(token, offset, torahAnytimeStart ? 8500 : 900,
          torahAnytimeStart ? openHotlineCacheSource : undefined);
        if (indexed?.entry) return await streamAudioFromOffset(indexed.entry, offset, res, onStart, rate, deadline);
        if (indexed?.progress) return await streamGrowingMp3(indexed.progress, indexed.frame, res, onStart, deadline);
      }
      const cached = await hotlineAudioCache.get(token);
      if (cached?.path) {
        prepareStream(cached);
        return await streamAudioFromOffset(cached, offset, res, onStart, rate, deadline);
      }
      try {
        await streamHotlineLiveSeek(token, offset, res, timing => {
          onStart(timing);
          if (req.method !== 'HEAD') hotlineAudioCache.open(token, openHotlineCacheSource).then(prepareStream).catch(() => {});
        }, rate, deadline);
        return;
      } catch (error) {
        if (res.destroyed || res.headersSent) throw error;
        console.warn('hotline seek using cache fallback', { source: token.kind, offset, rate,
          reason: hotlineAudioError(error) });
        // If the source cannot seek from a live stream, let the complete download finish.
      }
    }
    const download = hotlineAudioCache.open(token, openHotlineCacheSource, (offset || rate !== 1) ? null : res, onStart);
    download.then(prepareStream).catch(() => {});
    const entry = await withDeadline(download, Math.max(1, deadline - performance.now()), preparing);
    if (res.destroyed || res.headersSent || res.writableEnded || entry?.streamed) return;
    if (!entry) return unavailable();
    if (offset || rate !== 1) return await streamAudioFromOffset(entry, offset, res, onStart, rate, deadline);
    return await streamCachedAudio(entry, res, 0, onStart);
  } catch (error) {
    if (error.message === preparing) {
      if (!res.headersSent && !res.destroyed) {
        if (req.method !== 'HEAD') updateHotlinePlayback(token.playbackId, { preparing: true });
        hotlineAudioUnavailable(res);
      }
      return;
    }
    if (res.destroyed && ['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'ABORT_ERR'].includes(error.code)) return;
    hotlineMonitor.note('audio', token.recordingId || token.id);
    hotlineDiagnostics.audioFailures += 1;
    const detail = { recordingId: token.recordingId || token.id, playbackId: token.playbackId,
      source: token.kind, offset, rate, reason: hotlineAudioError(error),
      code: String(error?.code || '').slice(0, 80),
      upstreamStatus: error?.response?.status || error?.statusCode || error?.status,
      elapsedMs: Math.round(performance.now() - started) };
    updateHotlinePlayback(token.playbackId, { error: detail });
    console.error('hotline audio unavailable', detail);
    unavailable();
  }
});
app.get('/health', (_req, res) => res.json({ ok: true, contentStorage: githubContentsEnabled ? 'github' : 'filesystem' }));
app.post('/api/analytics/pageview', limitPublicWrites, async (req, res) => {
  const visitorId = String(req.body?.visitorId || '').trim();
  const eventId = String(req.body?.eventId || '').trim();
  const pagePath = String(req.body?.pagePath || '/').trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(visitorId) || !/^[A-Za-z0-9_-]{16,128}$/.test(eventId) || !pagePath.startsWith('/') || pagePath.startsWith('//')) {
    return res.status(400).json({ error: 'Invalid analytics event' });
  }
  try {
    const result = await recordPageView(visitorId, pagePath, eventId);
    res.set('Cache-Control', 'no-store').json({ ok: true, ...result });
  } catch (error) {
    console.error('analytics event failed', error.code || error.message);
    res.status(503).json({ error: 'Analytics temporarily unavailable' });
  }
});
app.get('/api/admin/analytics', requireAdmin, async (req, res) => {
  try {
    const analytics = await readAnalytics();
    const history = summarizeAnalytics(analytics);
    const days = Math.max(1, Math.min(365, Number(req.query.days) || 30));
    const selected = history.slice(0, days);
    res.json({
      timeZone: recordingTimeZone,
      today: selected[0] || { date: analyticsDate(), uniqueVisitors: 0, pageViews: 0 },
      history: selected,
      totals: {
        uniqueVisitors: selected.reduce((sum, day) => sum + day.uniqueVisitors, 0),
        pageViews: selected.reduce((sum, day) => sum + day.pageViews, 0),
      },
    });
  } catch (error) {
    console.error('analytics load failed', error.code || error.message);
    res.status(500).json({ error: 'Unable to load analytics' });
  }
});
let directoryRefresh = null;
let directoryLoadedAt = 0;
let directoryPublicRecordingIds = new Set();
async function refreshHotlineDirectory() {
  if (directoryLoadedAt && Date.now() - directoryLoadedAt < 5 * 60000) return;
  if (directoryRefresh) return directoryRefresh;
  directoryRefresh = Promise.all([readContent(), getRecordingDiscovery(), getTorahAnytimeRecordings()])
    .then(async ([content, discovery, imports]) => {
      const files = discovery.entries.map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath }));
      const home = buildHome(content, files, {}, discovery.rootContents.folders, imports);
      await hotlineDirectory.assign(home.recordings);
      directoryPublicRecordingIds = new Set(home.recordings.map(recording => recording.id));
      directoryLoadedAt = Date.now();
    }).finally(() => { directoryRefresh = null; });
  return directoryRefresh;
}
// Link resolution is independent of voice calls and uses only the public catalog.
app.get('/api/shiur-link/:code', async (req, res) => {
  const { code } = req.params;
  res.set('Cache-Control', 'no-store');
  if (!/^\d{4,32}$/.test(code)) return res.status(404).json({ error: 'Shiur not found' });
  try {
    await withDeadline(refreshHotlineDirectory(), 4500);
  } catch {
    return res.status(503).json({ error: 'Shiur lookup is temporarily unavailable' });
  }
  const node = hotlineDirectory.resolve(code);
  if (node?.kind !== 'recording' || !validId(node.id) || !directoryPublicRecordingIds.has(node.id)) {
    return res.status(404).json({ error: 'Shiur not found' });
  }
  return res.json({ recordingId: node.id });
});

app.use('/api', async (req, res, next) => {
  if (req.method !== 'GET' || !/^\/(?:home|rabbis(?:\/[^/]+)?|recording-details\/[^/]+|recordings\/folder\/[^/]+|categories(?:\/[^/]+)?|collections(?:\/[^/]+)?|search|time-frame)$/.test(req.path)) return next();
  try { await refreshHotlineDirectory(); }
  catch (error) { console.error('Hotline directory refresh failed', safeErrorCode(error)); }
  const originalJson = res.json;
  res.json = function(payload) {
    const visited = new Set();
    function annotate(value) {
      if (!value || typeof value !== 'object' || visited.has(value)) return;
      visited.add(value);
      if (value.id && hotlineDirectory.codeFor(value.id)) value.hotlineId = hotlineDirectory.codeFor(value.id);
      for (const child of Object.values(value)) annotate(child);
    }
    annotate(payload);
    return originalJson.call(this, payload);
  };
  next();
});
app.get('/api/recordings', async (_req, res) => { try { const [content, contents, externalRecordings] = await Promise.all([readContent(), listDriveContents(folderId), getTorahAnytimeRecordings()]); res.json({ recordings: buildHome(content,contents.recordings,{},contents.folders,externalRecordings).recordings, folders: contents.folders.map((folder) => publicFolder(folder, folderId)) }); } catch (error) { logDriveError('list recordings', error); console.error('recordings failed', safeErrorCode(error)); res.status(500).json({ error: 'Unable to load recordings', code: safeErrorCode(error) }); } });
app.get('/api/recordings/folder/:folderId', async (req, res) => { if (!validId(req.params.folderId)) return res.status(400).json({ error: 'Invalid folder ID' }); try {
  const requestedFolderId = req.params.folderId;
  if (requestedFolderId === 'bornstein-chanukah') {
    const content = await readContent();
    const recordings = applyRabbiArtwork(importedMetadata(content, bornsteinChanukahRecordings), mergeRabbis(content));
    return res.json({ folder: { id: requestedFolderId, name: 'Chanukah' }, folders: [], recordings });
  }
  const importedProfile = [breitowitzProfile, kestenbaumProfile].find((profile) => requestedFolderId === profile.id
    || requestedFolderId.startsWith(profile.id === breitowitzProfile.id ? 'breitowitz-' : 'kestenbaum-'));
  if (importedProfile) {
    const [content, external] = await Promise.all([readContent(), getTorahAnytimeRecordings()]);
    const rabbi = mergeRabbis(content).find((item) => item.id === importedProfile.id);
    if (rabbi?.enabled === false) return res.status(404).json({ error: 'Rabbi not found' });
    const recordings = applyRabbiArtwork(importedMetadata(content, external.filter((recording) => recording.rabbiId === importedProfile.id)), mergeRabbis(content));
    const library = folderLibrary(recordings, importedProfile, requestedFolderId);
    if (!library) return res.status(404).json({ error: 'Folder not found' });
    if (importedProfile.id === kestenbaumProfile.id) library.recordings.sort((a, b) => (a.seriesNumber || Infinity) - (b.seriesNumber || Infinity) || newestRecordingFirst(a, b));
    return res.json(library);
  }
  const torahAnytimeRootId = process.env.TORAHANYTIME_RABBI_FOLDER_ID || '1AtA-Pol_lcI_rObUeB1u-dYYgSW4fiwh';
  const torahAnytimeYearMatch = /^torahanytime-year-(\d+)-(\d{4}|unknown)$/.exec(requestedFolderId);
  if (torahAnytimeYearMatch && torahAnytimeYearMatch[1] === torahAnytimeSpeakerId) {
    const [content, externalCatalog] = await Promise.all([readContent(), getTorahAnytimeRecordings()]);
    const externalRecordings = applyRabbiArtwork(importedMetadata(content, externalCatalog), mergeRabbis(content));
    const folder = { id: requestedFolderId, name: torahAnytimeYearMatch[2] === 'unknown' ? 'Year unavailable' : torahAnytimeYearMatch[2] };
    const recordings = externalRecordings.filter((recording) => recording.folderPath?.some((item) => item.id === requestedFolderId));
    return res.json({ folder, recordings, folders: [] });
  }
  const { folderPath, ...folder } = await assertFolderUnderRoot(req.params.folderId); const isFeiferRoot = folder.id === torahAnytimeRootId; const needsExternalRecordings = isFeiferRoot || folder.parentId === torahAnytimeRootId; const [content, contents, covers, externalCatalog] = await Promise.all([readContent(), listDriveContents(req.params.folderId), readMapping(), needsExternalRecordings ? getTorahAnytimeRecordings() : Promise.resolve([])]); const externalRecordings = externalCatalog.filter((recording) => recording.rabbiId === torahAnytimeRootId); const existingYearFolders = isFeiferRoot ? contents.folders : (folder.parentId === torahAnytimeRootId && hebrewYearFromFolderName(folder.name) ? [folder] : []); const mappedExternalRecordings = mapTorahAnytimeYearFolders(externalRecordings, existingYearFolders); const recordings = buildHome(content, contents.recordings.map((file) => ({ ...file, _folderPath: folderPath })), covers, [folder], mappedExternalRecordings).recordings.filter((recording) => recording.rabbiId === folder.id || contents.recordings.some((file) => file.id === recording.id) || (folder.parentId === torahAnytimeRootId && recording.folderPath?.[1]?.id === folder.id)); const childFolders = contents.folders.map((childFolder) => publicFolder(childFolder, req.params.folderId)); if (isFeiferRoot) { const existingYearNames = new Set(contents.folders.map((childFolder) => hebrewYearFromFolderName(childFolder.name)).filter(Boolean)); const virtualYears = new Map(); for (const recording of externalRecordings) { const yearFolder = recording.folderPath?.[1]; if (yearFolder?.id && yearFolder.name && !existingYearNames.has(hebrewYearFromFolderName(yearFolder.name))) virtualYears.set(yearFolder.id, yearFolder); } childFolders.push(...[...virtualYears.values()].map((childFolder) => publicFolder(childFolder, torahAnytimeRootId))); } const discovered = discoveryCache?.entries || [];
  const allPaths = discovered.filter((entry) => entry.folderPath?.some((item) => item.id === folder.id));
  const countedFolders = childFolders.map((child) => ({
    ...child,
    recordingCount: discovered.length
      ? allPaths.filter((entry) => entry.folderPath?.some((item) => item.id === child.id)).length
        + mappedExternalRecordings.filter((recording) => recording.folderPath?.some((item) => item.id === child.id)).length
      : undefined,
  }));
  res.json({ folder, recordings, folders: countedFolders }); } catch (error) { console.error('folder recordings failed', safeErrorCode(error)); res.status(safeErrorCode(error) === 'drive_folder_not_found' ? 404 : 500).json({ error: 'Unable to load folder', code: safeErrorCode(error) }); } });
app.get('/api/home', async (req, res) => { try { if (req.query.summary === '1') return res.json(await buildHomeSummary()); const [content, covers, discovery, externalRecordings] = await Promise.all([readContent(), readMapping(), getRecordingDiscovery(), getTorahAnytimeRecordings()]); const files = discovery.entries.map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath })); const home = buildHome(content, files, covers, discovery.rootContents.folders, externalRecordings); const { _recordingIndex, ...publicHome } = home; res.json({ ...publicHome, folders: discovery.rootContents.folders.map((folder) => publicFolder(folder, folderId)) }); } catch (error) { logDriveError('load homepage', error); console.error('home failed', safeErrorCode(error)); res.status(500).json({ error: 'Unable to load homepage' }); } });
app.get('/api/home/calendar', async (_req, res) => {
  try {
    const [content, covers, discovery, externalRecordings] = await Promise.all([readContent(), readMapping(), getRecordingDiscovery(), getTorahAnytimeRecordings()]);
    const files = discovery.entries.map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath }));
    const home = buildHome(content, files, covers, discovery.rootContents.folders, externalRecordings);
    res.set('Cache-Control', 'no-store');
    res.json({
      calendarDate: currentDateInTimeZone(recordingTimeZone),
      featuredShiurim: home.featuredShiurim,
      dateFeaturedShiurim: home.dateFeaturedShiurim,
      thisWeekParsha: home.thisWeekParsha,
      thisWeekParshaName: home.thisWeekParshaName,
      thisWeekParshaRecordings: home.thisWeekParshaRecordings,
    });
  } catch (error) {
    console.error('home calendar failed', safeErrorCode(error));
    res.status(500).json({ error: 'Unable to load calendar recordings' });
  }
});
app.get('/api/categories', async (_req, res) => { try { const content = await readContent(); res.json({ categories: topicTree(content.categories).all.filter((category) => category.enabled !== false && !category.parentId).sort(compareCategories).map(publicCategory) }); } catch { res.status(500).json({ error: 'Unable to load categories' }); } });
app.get('/api/categories/:id/image', async (req, res) => {
  try {
    const content = await readContent();
    const category = findEntity(content.categories, req.params.id);
    if (!category?.imageFile) return res.status(404).end();
    const bytes = await readStoredFile(category.imageFile);
    if (!bytes) return res.status(404).end();
    return res.type(path.extname(category.imageFile)).set('Cache-Control', 'public, max-age=300').send(bytes);
  } catch (error) {
    console.error('category cover load failed', error.code || error.message);
    return res.status(500).end();
  }
});
// One catalog for adjacent category clicks; share in-flight work and discard failed loads.
let categorySnapshot;
function getCategorySnapshot() {
  if (categorySnapshot && categorySnapshot.until > Date.now()) return categorySnapshot.promise;
  const promise = Promise.all([readContent(),readMapping(),getRecordingDiscovery(),getTorahAnytimeRecordings()])
    .then(([content,covers,discovery,imports]) => {
      const files = discovery.entries.map(({file,folder,folderPath})=>({...file,_folderContext:folder,_folderPath:folderPath}));
      const {all,rules} = topicTree(content.categories);
      const shmuz = new Set(content.categories.filter(c=>c.enabled !== false && /^shmuzin$/i.test(c.name.trim())).flatMap(c=>[...getDescendantCategoryIds(all,c.id)]));
      return {all,rules,shmuz,recordings:buildHome(content,files,covers,discovery.rootContents.folders,imports).recordings, results:new Map()};
    }).catch(error=>{ if(categorySnapshot?.promise===promise) categorySnapshot=null; throw error; });
  categorySnapshot = {promise,until:Date.now()+60000};
  return promise;
}
app.get('/api/categories/:id', async (req,res) => {
  try {
    const navigation = req.query.navigation === '1';
    const snapshot = navigation ? null : await getCategorySnapshot();
    const all = snapshot?.all || topicTree((await readContent()).categories).all;
    const category = all.find(c=>c.id===req.params.id && c.enabled!==false);
    if (!category) return res.status(404).json({error:'Category not found'});
    const subcategories = all.filter(c=>c.parentId===category.id && c.enabled!==false).sort(compareCategories).map(publicCategory);
    if(navigation) return res.json({category:publicCategory(category),subcategories});
    if (!snapshot.results.has(category.id)) {
      const ids=getDescendantCategoryIds(all,category.id);
      const rules=[...snapshot.rules].filter(([id])=>ids.has(id)).map(([,rule])=>rule);
      snapshot.results.set(category.id,snapshot.recordings.filter(r=>ids.has(r.categoryId)||rules.some(rule=>topicMembership(r,rule,snapshot.shmuz))));
    }
    res.json({category:publicCategory(category),subcategories,recordings:snapshot.results.get(category.id)});
  } catch { res.status(500).json({error:'Unable to load category'}); }
});
app.get('/api/admin/drive/folders', requireAdmin, async (req, res) => {
  if (req.query.parentId && !validId(String(req.query.parentId))) return res.status(400).json({ error: 'Invalid folder ID' });
  try {
    const parentId = String(req.query.parentId || folderId);
    const imported = [breitowitzProfile,kestenbaumProfile].find(profile => parentId===profile.id || parentId.startsWith(profile===breitowitzProfile?'breitowitz-':'kestenbaum-'));
    if (imported) {
      if (req.query.upload === '1') return res.status(404).json({error:'Choose a folder in Google Drive.'});
      const records=(await getTorahAnytimeRecordings()).filter(r=>r.rabbiId===imported.id);
      const library=folderLibrary(records,imported,parentId);
      if (!library) return res.status(404).json({error:'Folder not found'});
      return res.json({folder:library.folder, folders:library.folders.map(f=>publicFolder(f,parentId))});
    }
    const parent = await assertFolderUnderRoot(parentId);
    const contents = await listDriveContents(parentId);
    res.json({ folder: parent, folders: [...contents.folders,...(parentId===folderId && req.query.upload!=='1'?[breitowitzProfile,kestenbaumProfile]:[])].map((child) => publicFolder(child, parentId)) });
  } catch (error) {
    console.error('admin drive folders failed', safeErrorCode(error));
    res.status(safeErrorCode(error) === 'drive_folder_not_found' ? 404 : 500).json({ error: 'Unable to browse Drive folders', code: safeErrorCode(error) });
  }
});
let driveWriteClient;
async function getDriveForWriting() {
  if (driveWriteClient) return driveWriteClient;
  const clientId = process.env.GOOGLE_DRIVE_UPLOAD_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_DRIVE_UPLOAD_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_DRIVE_UPLOAD_REFRESH_TOKEN;
  let auth;
  if (clientId && clientSecret && refreshToken) {
    auth = new google.auth.OAuth2(clientId, clientSecret);
    auth.setCredentials({ refresh_token: refreshToken });
  } else {
    auth = new google.auth.GoogleAuth({ credentials: getCredentials(), scopes: ['https://www.googleapis.com/auth/drive'], clientOptions: { transporterOptions: { timeout: 15000 } } });
  }
  await withDeadline(auth.getAccessToken(), 12000, 'Drive authorization timed out');
  driveWriteClient = google.drive({ version: 'v3', auth, timeout: 15000 });
  return driveWriteClient;
}

function requireUploadSameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    const parsed = new URL(origin);
    const allowed = ['https://shivtitorah.com', 'https://www.shivtitorah.com', 'https://darchei-torah.onrender.com'];
    if (parsed.host === req.get('host') || allowed.includes(parsed.origin)) return next();
  } catch (error) {
    return res.status(403).json({ error: 'Invalid request origin' });
  }
  return res.status(403).json({ error: 'Cross-origin upload access is not permitted' });
}
app.get('/api/admin/drive/upload-folders', requireAdmin, requireUploadSameOrigin, async (req, res) => {
  try {
    const id = req.query.parentId === undefined ? uploadFolders.ROOT_ID : req.query.parentId;
    res.set('Cache-Control', 'no-store').json(await uploadFolders.browse(await getDriveForWriting(), id));
  } catch (error) {
    const status = error.uploadFolderError ? error.status : 500;
    if (status === 500) console.error('upload folder browse failed', safeErrorCode(error));
    res.status(status).json({ error: status === 500 ? 'Unable to browse upload folders' : error.message });
  }
});
app.post('/api/admin/drive/upload-folders', requireAdmin, requireUploadSameOrigin, async (req, res) => {
  try {
    const parentId = req.body?.parentId;
    const folder = await uploadFolders.create(await getDriveForWriting(), parentId, req.body?.name);
    driveContentsCache.delete(parentId);
    invalidateRecordingDiscovery();
    res.status(201).json({ folder });
  } catch (error) {
    const status = error.uploadFolderError ? error.status : 500;
    if (status === 500) console.error('upload folder creation failed', safeErrorCode(error));
    res.status(status).json({ error: status === 500 ? 'Unable to create Drive folder' : error.message });
  }
});
const driveUploads = createDriveUploads({
  directory: path.join(dataDirectory, 'private-upload-sessions'),
  getDrive: getDriveForWriting,
  invalidate: (parentId) => { driveContentsCache.delete(parentId); invalidateRecordingDiscovery(); },
});
function uploadFailure(res, error) {
  if (error.uploadError || error.uploadFolderError)
    return res.status(error.status).json({ error: error.message, retryable: error.retryable === true });
  const reason = error.response?.data?.error?.errors?.[0]?.reason;
  if (reason === 'storageQuotaExceeded') return res.status(503).json({
    error: 'Drive storage authorization is required. Configure a user upload account or a writable shared drive.', retryable: false,
  });
  console.error('Drive recording upload failed', safeErrorCode(error));
  return res.status(502).json({ error: 'Drive upload paused. Check its status and retry on Wi-Fi.' });
}
app.post('/api/admin/drive/uploads', requireAdmin, requireUploadSameOrigin, async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await driveUploads.start(req.body)); }
  catch (error) { uploadFailure(res, error); }
});
app.get('/api/admin/drive/uploads/:id', requireAdmin, requireUploadSameOrigin, async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await driveUploads.status(req.params.id)); }
  catch (error) { uploadFailure(res, error); }
});
app.put('/api/admin/drive/uploads/:id', requireAdmin, requireUploadSameOrigin,
  express.raw({ type: 'application/octet-stream', limit: '4mb' }), async (req, res) => {
    try {
      if (!/^\d+$/.test(String(req.query.offset ?? ''))) return res.status(400).json({ error: 'Upload offset is required' });
      res.set('Cache-Control', 'no-store').json(await driveUploads.chunk(req.params.id, Number(req.query.offset), req.body));
    } catch (error) { uploadFailure(res, error); }
  });
const getStudyIndex = createStudyIndex(githubRequest);
app.get('/api/device/study-index', async (_req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await getStudyIndex()); }
  catch (error) { res.status(503).json({error:'Study texts are temporarily unavailable. Saved texts remain on your player.'}); }
});
app.get('/api/rabbis', async (_req, res) => {
  try {
    // Rabbi metadata already lives in the saved catalog and root Drive folders.
    // Do not download an external lecture catalog to display this directory.
    const [content, contents] = await Promise.all([readContent(), listDriveContents(folderId)]);
    res.json({ rabbis: mergeRabbis(content, contents.folders).filter((rabbi) => rabbi.enabled !== false).map(publicRabbi) });
  } catch (error) {
    console.error('rabbi directory failed', safeErrorCode(error));
    res.status(503).json({ error: 'The Rabbis directory is temporarily unavailable. Please try again.' });
  }
});
app.get('/api/rabbis/:id', async (req, res) => {
  try {
    if (req.query.summary === '1') {
      const [content, contents] = await Promise.all([readContent(), listDriveContents(folderId)]);
      const rabbi = mergeRabbis(content, contents.folders).find((item) => item.id === req.params.id || item.name === req.params.id);
      if (!rabbi || rabbi.enabled === false) return res.status(404).json({ error: 'Rabbi not found' });
      return res.json({ rabbi: publicRabbi(rabbi) });
    }
    const [content, covers, discovery, externalRecordings] = await Promise.all([readContent(), readMapping(), getRecordingDiscovery(), getTorahAnytimeRecordings()]);
    const rabbis = mergeRabbis(content, discovery.rootContents.folders);
    const rabbi = rabbis.find((item) => item.id === req.params.id || item.name === req.params.id) || findEntity(content.rabbis, req.params.id);
    if (!rabbi || rabbi.enabled === false) return res.status(404).json({ error: 'Rabbi not found' });
    const files = discovery.entries.filter((entry) => entry.folder?.id === rabbi.id).map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath }));
    const home = buildHome(content, files, covers, discovery.rootContents.folders, externalRecordings);
    const recordings = home.recordings.filter((recording) => recording.rabbiId === rabbi.id || (!recording.rabbiId && recording.rabbiName === rabbi.name)).sort(newestRecordingFirst);
    if (req.query.overview === '1') {
      const library = folderLibrary(recordings, { id: rabbi.id, name: rabbi.name });
      return res.json({
        rabbi: publicRabbi(rabbi), recordingCount: recordings.length,
        latestRecordings: recordings.slice(0, 8), recordingIds: recordings.map((recording) => recording.id),
        folders: library?.folders || [],
      });
    }
    res.json({ rabbi: publicRabbi(rabbi), recordings });
  } catch {
    res.status(503).json({ error: 'Unable to load Rabbi profile' });
  }
});
app.get('/api/time-frame', async (req, res) => { const targetMinutes = Number(req.query.minutes); const requestedDate = String(req.query.date || '').trim(); if (!Number.isInteger(targetMinutes) || targetMinutes < 5 || targetMinutes > 120) return res.status(400).json({ error: 'Minutes must be an integer between 5 and 120' }); if (requestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) return res.status(400).json({ error: 'Date must use YYYY-MM-DD' }); try { const [content, covers, discovery, externalRecordings] = await Promise.all([readContent(), readMapping(), getRecordingDiscovery(), getTorahAnytimeRecordings()]); const files = discovery.entries.map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath })); const allRecordings = buildHome(content, files, covers, discovery.rootContents.folders, externalRecordings).recordings; const dateRecordings = requestedDate ? allRecordings.filter((recording) => recording.recordingDate === requestedDate) : allRecordings; const durationPendingCount = dateRecordings.filter((recording) => !Number.isFinite(Number(recording.durationSeconds)) || Number(recording.durationSeconds) <= 0).length; const recordings = findTimeFrameRecordings(dateRecordings, targetMinutes); res.json({ targetMinutes, requestedDate: requestedDate || null, toleranceMinutes: timeFrameToleranceMinutes(targetMinutes), recordings, scannedRecordingCount: dateRecordings.length, durationPendingCount, complete: durationPendingCount === 0 }); } catch (error) { console.error('time frame failed', safeErrorCode(error)); res.status(500).json({ error: 'Unable to find recordings for this time frame' }); } });
app.get('/api/collections', async (_req, res) => { try { const [content, files, covers, externalRecordings] = await Promise.all([readContent(), listRecordings(), readMapping(), getTorahAnytimeRecordings()]); const home = buildHome(content, files, covers, [], externalRecordings); res.json({ collections: collectionCatalog(content, home.recordings).map((item) => ({ ...item, recordingCount: item.recordingIds.length })) }); } catch { res.status(500).json({ error: 'Unable to load collections' }); } });
app.get('/api/collections/:id', async (req, res) => { try { const [content, files, covers, externalRecordings] = await Promise.all([readContent(), listRecordings(), readMapping(), getTorahAnytimeRecordings()]); const home = buildHome(content, files, covers, [], externalRecordings); const collection = collectionCatalog(content, home.recordings).find((item) => item.id === req.params.id); if (!collection) return res.status(404).json({ error: 'Collection not found' }); res.json({ collection, recordings: (collection.recordingIds || []).map((id) => home._recordingIndex[id]).filter(Boolean) }); } catch { res.status(500).json({ error: 'Unable to load collection' }); } });
app.get('/api/recording-details/:id', async (req, res) => { try { const [content, files, covers, externalRecordings] = await Promise.all([readContent(), listRecordings(), readMapping(), getTorahAnytimeRecordings()]); const home = buildHome(content, files, covers, [], externalRecordings); const recording = home._recordingIndex[req.params.id]; if (!recording) return res.status(404).json({ error: 'Recording not found' }); try { const [numbered] = await withDeadline(hotlineShiurNumbers.assign([recording]), 2500); recording.shiurNumber = numbered.shiurNumber; } catch { recording.shiurNumber = hotlineShiurNumbers.numberFor(recording.id); } const related = home.recordings.filter((item) => item.id !== recording.id && ((item.rabbiId && item.rabbiId === recording.rabbiId) || (item.categoryId && item.categoryId === recording.categoryId))).slice(0, 8); res.json({ recording, related }); } catch { res.status(500).json({ error: 'Unable to load recording details' }); } });
app.get('/api/search', async (req, res) => {
  try {
    const [content, files, covers, externalRecordings] = await Promise.all([readContent(), listRecordings(), readMapping(), getTorahAnytimeRecordings().catch(() => [])]);
    const home = buildHome(content, files, covers, [], externalRecordings);
    const options = Object.fromEntries(['q', 'rabbi', 'category', 'collection', 'sort', 'duration', 'from', 'to'].map((key) => [key, String(req.query[key] || '').slice(0, 200)]));
    const validDate = (value) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
    if (!validDate(options.from) || !validDate(options.to) || (options.from && options.to && options.from > options.to)) return res.status(400).json({ error: 'Use valid YYYY-MM-DD dates in chronological order' });
    res.json(searchCatalog(home.recordings, content.collections || [], options));
  } catch {
    res.status(503).json({ error: 'The library could not be reached. Please try again.' });
  }
});
app.post('/api/recordings/:id/play', limitPublicWrites, async (req, res) => { if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid recording ID' }); try { const content = await readContent(); const current = content.recordings[req.params.id] || {}; content.recordings[req.params.id] = { ...current, playCount: Number(current.playCount || 0) + 1 }; await writeContent(content); res.json({ playCount: content.recordings[req.params.id].playCount }); } catch { res.status(500).json({ error: 'Unable to record play' }); } });
app.put('/api/admin/content', requireAdmin, async (req, res) => { if (!req.body || typeof req.body !== 'object') return res.status(400).json({ error: 'Content object is required' }); try { const current = await readContent(); const next = { ...current, ...req.body, settings: { ...current.settings, ...(req.body.settings || {}) } }; await writeContent(next); res.json({ content: next }); } catch { res.status(500).json({ error: 'Unable to save content' }); } });
app.get('/api/admin/content', requireAdmin, async (_req, res) => { try { res.json({ content: await readContent() }); } catch { res.status(500).json({ error: 'Unable to load content' }); } });
app.get('/api/admin/rabbis', requireAdmin, async (_req, res) => { try { const [content, contents] = await Promise.all([readContent(), listDriveContents(folderId)]); res.json({ rabbis: mergeRabbis(content, contents.folders).filter((rabbi) => rabbi.enabled !== false).map(publicRabbi) }); } catch { res.status(500).json({ error: 'Unable to load Rabbis' }); } });
app.get('/api/admin/categories', requireAdmin, async (_req, res) => { try { const content = await readContent(); res.json({ categories: [...content.categories].sort(compareCategories).map(publicCategory), defaultTimeZone: recordingTimeZone }); } catch { res.status(500).json({ error: 'Unable to load categories' }); } });
const titleRecoveryBytes = 512 * 1024;
const titleRecoveryBatchSize = 40;
async function readAudioHead(drive, fileId) {
  const response = await drive.files.get({ fileId, alt: 'media', supportsAllDrives: false }, { responseType: 'stream', headers: { Range: `bytes=0-${titleRecoveryBytes - 1}` } });
  const chunks = [];
  let length = 0;
  for await (const chunk of response.data) {
    chunks.push(chunk);
    length += chunk.length;
    if (length >= titleRecoveryBytes) { response.data.destroy(); break; }
  }
  return Buffer.concat(chunks).subarray(0, titleRecoveryBytes);
}
// Reads only the first 512 KB of each untitled recording to look for an embedded title tag; never modifies Drive.
app.post('/api/admin/recordings/recover-titles', requireAdmin, async (_req, res) => {
  try {
    const [content, discovery] = await Promise.all([readContent(), getRecordingDiscovery()]);
    const untitled = discovery.entries.map(({ file }) => file).filter((file) => !recordingMetadata(content, file).title);
    const pending = untitled.filter((file) => !content.recordings[file.id]?.embeddedTitleCheckedAt);
    const batch = pending.slice(0, titleRecoveryBatchSize);
    const drive = await getDrive();
    const found = new Map();
    for (const file of batch) {
      let title = '';
      try { title = await probeEmbeddedTitle(await readAudioHead(drive, file.id), { timeZone: recordingTimeZone, israel: hebcalIsrael }); } catch (error) { console.error('embedded title probe skipped', safeErrorCode(error)); }
      found.set(file.id, title);
    }
    const checkedAt = new Date().toISOString();
    await mutateContent((latest) => {
      for (const [id, title] of found) {
        const current = latest.recordings[id] || {};
        latest.recordings[id] = { ...current, ...(title && !current.title ? { title, titleSource: 'embedded-tag', updatedAt: checkedAt } : {}), embeddedTitleCheckedAt: checkedAt };
      }
    });
    const recovered = [...found.values()].filter(Boolean).length;
    res.json({ untitledTotal: untitled.length, checked: batch.length, recovered, remainingToCheck: pending.length - batch.length });
  } catch (error) {
    console.error('title recovery failed', safeErrorCode(error));
    res.status(500).json({ error: 'Unable to recover titles' });
  }
});
app.get('/api/admin/featured', requireAdmin, async (_req, res) => {
  try {
    const { recordings, featuredShiurim } = await buildHomeSummary();
    const compact = ({id, title, rabbiName, source, category, coverUrl, rabbiPhotoUrl, recordedDateLabel, featuredMode}) =>
      ({id, title, rabbiName, source, category, coverUrl:coverUrl || rabbiPhotoUrl, recordedDateLabel, featuredMode});
    res.json({ live: featuredShiurim.map(compact), library: recordings.filter(r => hasDisplayableRecordingTitle(r.title)).map(compact) });
  } catch { res.status(500).json({error:'Unable to load Featured Shiurim'}); }
});
registerRecordingAdmin(app,{
  multer,google,requireAdmin,rootFolderId:folderId,readContent,mutateContent,
  onUploaded(destination){
    const invalidate=()=>{
      driveContentsCache.delete(destination);
      invalidateRecordingDiscovery();
      categorySnapshot=null;
      if(hotlineCatalogCache) hotlineCatalogCache.expiresAt=0;
    };
    invalidate();
    // A listing started before the upload may still fill an older snapshot.
    const pending=[driveContentsPromises.get(destination),discoveryPromise].filter(Boolean);
    if(pending.length) void Promise.allSettled(pending).then(invalidate);
  },
});
app.get('/api/admin/recordings', requireAdmin, async (_req, res) => { try { const [content, covers, discovery, imports] = await Promise.all([readContent(), readMapping(), getRecordingDiscovery(), getTorahAnytimeRecordings()]); const files = discovery.entries.map(({ file, folder, folderPath }) => ({ ...file, _folderContext: folder, _folderPath: folderPath })); const recordings = buildHome(content, files, covers, discovery.rootContents.folders, imports, true).recordings.map((recording) => ({ ...recording, description: recording.description || '', visible: recording.visible !== false, featured: Boolean(recording.featured), trending: Boolean(recording.trending), new: Boolean(recording.new), sortOrder: Number(recording.sortOrder || 0) })); res.json({ recordings }); } catch { res.status(500).json({ error: 'Unable to load recordings' }); } });
app.get('/api/admin/discovery-diagnostics', requireAdmin, async (_req, res) => {
  try {
    const discovery = await getRecordingDiscovery();
    const missingDriveDuration = discovery.entries.filter(({ file }) => !Number.isFinite(Number(file.videoMediaMetadata?.durationMillis))).length;
    const content = await readContent();
    const stillMissingDuration = discovery.entries.filter(({ file }) => {
      const saved = content.recordings[file.id];
      return asFiniteNumber(saved?.durationSeconds, null) === null && !Number.isFinite(Number(file.videoMediaMetadata?.durationMillis));
    }).length;
    res.json({
      totalFilesScanned: discovery.diagnostics.totalFiles,
      foldersDiscovered: discovery.diagnostics.folders,
      shortcutsSeen: discovery.diagnostics.shortcuts,
      shortcutsUnresolved: discovery.diagnostics.unresolvedShortcuts,
      audioRecordingsDiscovered: discovery.entries.length,
      rejectedByMimeType: discovery.diagnostics.rejectedByMimeType,
      recordingsMissingDriveDuration: missingDriveDuration,
      recordingsStillMissingDurationAfterCache: stillMissingDuration,
    });
  } catch (error) {
    console.error('discovery diagnostics failed', safeErrorCode(error));
    res.status(500).json({ error: 'Unable to load discovery diagnostics', code: safeErrorCode(error) });
  }
});
app.post('/api/admin/recordings/:id/analyze-shiur-start', requireAdmin, async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid recording ID' });
  let tempPath;
  try {
    const file = (await listRecordings()).find((entry) => entry.id === req.params.id);
    if (!file) return res.status(404).json({ error: 'Recording not found' });
    const content = await readContent();
    tempPath = path.join('/tmp', `darchei-torah-shiur-${req.params.id}-${Date.now()}.tmp`);
    const drive = await getDrive();
    const partialResponse = await drive.files.get(
      { fileId: file.id, alt: 'media' },
      { responseType: 'stream', headers: { Range: 'bytes=0-12582911' } },
    );
    await writeStreamToFile(partialResponse.data, tempPath);
    let analysis = await detectSpeechStartFromAudioFile(tempPath);

    // Some MP4/3GP recordings keep their index at the end; only those fall back to a full download.
    if (!analysis) {
      const completeResponse = await drive.files.get(
        { fileId: file.id, alt: 'media' },
        { responseType: 'stream' },
      );
      await writeStreamToFile(completeResponse.data, tempPath);
      analysis = await detectSpeechStartFromAudioFile(tempPath);
    }
    if (!analysis) return res.status(422).json({ error: 'Speech-start detection is not available for this recording.' });

    const current = content.recordings[req.params.id] || {};
    content.recordings[req.params.id] = {
      ...current,
      shiurStartSeconds: Number(analysis.startSeconds),
      shiurStartSource: 'automatic',
      shiurStartConfidence: Number(analysis.confidence),
      shiurSkipEnabled: analysis.startSeconds > 0,
      ...(analysis.durationSeconds ? { durationSeconds: analysis.durationSeconds } : {}),
      updatedAt: new Date().toISOString(),
    };
    await writeContent(content);
    res.json({ recording: recordingMetadata(content, file), detected: analysis });
  } catch (error) {
    console.error('shiur start analyze failed', error);
    res.status(500).json({ error: 'Unable to analyze shiur start' });
  } finally {
    if (tempPath) await fsp.unlink(tempPath).catch((error) => {
      if (error.code !== 'ENOENT') console.error('shiur analysis cleanup failed', error.message);
    });
  }
});
app.post('/api/admin/rabbis', requireAdmin, async (req, res) => { const name = String(req.body?.name || '').trim(); if (!name) return res.status(400).json({ error: 'Rabbi name is required' }); try { const content = await readContent(); const rabbi = { id: newContentId('rabbi'), name: name.slice(0, 160), description: String(req.body.description || '').slice(0, 500), biography: String(req.body.biography || '').slice(0, 5000), featured: Boolean(req.body.featured), enabled: req.body.enabled !== false, sortOrder: Number(req.body.sortOrder || content.rabbis.length), photoUrl: null, createdAt: new Date().toISOString() }; content.rabbis.push(rabbi); await writeContent(content); res.status(201).json({ rabbi: publicRabbi(rabbi) }); } catch { res.status(500).json({ error: 'Unable to create Rabbi' }); } });
app.patch('/api/admin/rabbis/:id', requireAdmin, async (req, res) => { try { const [content, rootContents] = await Promise.all([readContent(), listDriveContents(folderId)]); const folder = rootContents.folders.find((item) => item.id === req.params.id); const rabbi = findEntity(content.rabbis, req.params.id) || (folder ? ensureDiscoveredRabbi(content, folder) : [breitowitzProfile, kestenbaumProfile].some((profile) => profile.id === req.params.id) ? ensureDiscoveredRabbi(content, [breitowitzProfile, kestenbaumProfile].find((profile) => profile.id === req.params.id)) : null); if (!rabbi) return res.status(404).json({ error: 'Rabbi not found' }); Object.assign(rabbi, { ...req.body, name: req.body.name === undefined ? rabbi.name : String(req.body.name).trim().slice(0, 160), description: req.body.description === undefined ? rabbi.description : String(req.body.description).slice(0, 500), biography: req.body.biography === undefined ? rabbi.biography : String(req.body.biography).slice(0, 5000), sortOrder: req.body.sortOrder === undefined ? rabbi.sortOrder : Number(req.body.sortOrder), featured: req.body.featured === undefined ? rabbi.featured : Boolean(req.body.featured), enabled: req.body.enabled === undefined ? rabbi.enabled : Boolean(req.body.enabled), updatedAt: new Date().toISOString() }); if (!rabbi.name) return res.status(400).json({ error: 'Rabbi name is required' }); await writeContent(content); invalidateRecordingDiscovery(); res.json({ rabbi: publicRabbi(rabbi) }); } catch { res.status(500).json({ error: 'Unable to update Rabbi' }); } });
app.delete('/api/admin/rabbis/:id', requireAdmin, async (req, res) => { try { const [content, rootContents] = await Promise.all([readContent(), listDriveContents(folderId)]); const folder = rootContents.folders.find((item) => item.id === req.params.id); const rabbi = findEntity(content.rabbis, req.params.id) || (folder ? ensureDiscoveredRabbi(content, folder) : [breitowitzProfile, kestenbaumProfile].some((profile) => profile.id === req.params.id) ? ensureDiscoveredRabbi(content, [breitowitzProfile, kestenbaumProfile].find((profile) => profile.id === req.params.id)) : null); if (!rabbi) return res.status(404).json({ error: 'Rabbi not found' }); if (folder || [breitowitzProfile.id, kestenbaumProfile.id].includes(rabbi.id)) { rabbi.enabled = false; rabbi.updatedAt = new Date().toISOString(); } else content.rabbis = content.rabbis.filter((item) => item.id !== req.params.id); await writeContent(content); invalidateRecordingDiscovery(); res.json({ deleted: true }); } catch { res.status(500).json({ error: 'Unable to delete Rabbi' }); } });

const jpegConversions = new Map();
async function rabbiJpeg(id, bytes, {thumbnail=false}={}) {
  const key = id + ':' + (thumbnail?'pdf:':'') + crypto.createHash('sha256').update(bytes).digest('hex');
  if (jpegConversions.has(key)) return jpegConversions.get(key);
  const pending = (async () => {
    const directory = await fsp.mkdtemp(path.join(require('node:os').tmpdir(), 'shivti-cover-'));
    try {
      const input = path.join(directory, 'input');
      const output = path.join(directory, 'cover.jpg');
      await fsp.writeFile(input, bytes);
      await runCommand(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-max_pixels', '16777216', ...(thumbnail?['-xerror']:[]), '-i', input, ...(thumbnail?['-vf','scale=360:360:force_original_aspect_ratio=decrease:force_divisible_by=2']:[]), '-frames:v', '1', '-threads', '1', '-q:v', thumbnail?'4':'2', output], { timeout:thumbnail?4500:15000 });
      return await fsp.readFile(output);
    } finally { await fsp.rm(directory, {recursive:true,force:true}); }
  })();
  jpegConversions.set(key, pending);
  try { return await pending; } finally { jpegConversions.delete(key); }
}
async function convertExistingRabbiCovers() {
  const content = await readContent();
  for (const rabbi of content.rabbis) {
    if (!hasMaintenanceHeadroom()) return false;
    if (!rabbi.photoUrl?.startsWith('/api/rabbis/')) continue;
    if (await readStoredFile(`rabbis/${rabbi.id}.jpg`)) continue;
    for (const type of ['png','webp']) {
      const bytes = await readStoredFile(`rabbis/${rabbi.id}.${type}`);
      if (!bytes) continue;
      try {
        const jpeg = await rabbiJpeg(rabbi.id, bytes);
        await writeStoredFile(`rabbis/${rabbi.id}.jpg`, jpeg, 'Convert Shivti Rabbi cover to JPEG');
      } catch (error) { console.error('Rabbi JPEG conversion failed', rabbi.id, error.message); }
      break;
    }
  }
  return true;
}

app.post('/api/admin/rabbis/:id/photo', requireAdmin, upload.single('image'), async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid Rabbi ID', code: 'invalid_rabbi_id' });
  if (!req.file) return res.status(400).json({ error: 'An image file is required', code: 'missing_image' });
  if (!allowedMimeTypes.has(req.file.mimetype)) return res.status(400).json({ error: 'Only JPEG, PNG, and WebP images are supported', code: 'unsupported_image_type' });
  if (!isValidImage(req.file.buffer, req.file.mimetype)) return res.status(400).json({ error: 'The uploaded file is not a valid image', code: 'invalid_image' });
  try {
    const [content, rootContents] = await Promise.all([readContent(), listDriveContents(folderId)]);
    const folder = rootContents.folders.find((item) => item.id === req.params.id);
    const rabbi = findEntity(content.rabbis, req.params.id) || (folder ? ensureDiscoveredRabbi(content, folder) : [breitowitzProfile, kestenbaumProfile].some((profile) => profile.id === req.params.id) ? ensureDiscoveredRabbi(content, [breitowitzProfile, kestenbaumProfile].find((profile) => profile.id === req.params.id)) : null);
    if (!rabbi) return res.status(404).json({ error: 'Rabbi not found', code: 'rabbi_not_found' });
    const ext = 'jpg';
    const jpeg = req.file.mimetype === 'image/jpeg' ? req.file.buffer : await rabbiJpeg(rabbi.id, req.file.buffer);
    const photoUrl = `/api/rabbis/${encodeURIComponent(rabbi.id)}/photo`;
    await writeStoredFile(`rabbis/${rabbi.id}.${ext}`, jpeg, 'Update Shivti Rabbi cover');
    rabbi.photoUrl = photoUrl;
    rabbi.updatedAt = new Date().toISOString();
    await writeContent(content);
    await Promise.all([...allowedMimeTypes].filter((mimeType) => mimeType !== 'image/jpeg').map((mimeType) => deleteStoredFile(`rabbis/${rabbi.id}.${extension(mimeType)}`, 'Remove replaced Shivti Rabbi cover'))).catch((error) => console.error('old Rabbi photo cleanup failed', error.code || error.message));
    invalidateRecordingDiscovery();
    res.json({ rabbi: publicRabbi(rabbi), photo: { url: photoUrl, mimeType: 'image/jpeg', fileName: req.file.originalname || `rabbi-cover.${ext}` } });
  } catch (error) {
    const code = error?.code || 'photo_storage_error';
    console.error('rabbi photo save failed', code, error?.message || error);
    res.status(error?.status >= 400 && error.status < 600 ? error.status : 500).json({ error: 'Unable to save Rabbi photo', code });
  }
});
app.delete('/api/admin/rabbis/:id/photo', requireAdmin, async (req, res) => { try { const content = await readContent(); const profile = [breitowitzProfile, kestenbaumProfile].find((item) => item.id === req.params.id); const rabbi = findEntity(content.rabbis, req.params.id) || (profile ? ensureDiscoveredRabbi(content, profile) : null); if (!rabbi) return res.status(404).json({ error: 'Rabbi not found' }); await Promise.all([...allowedMimeTypes].map((mimeType) => deleteStoredFile(`rabbis/${rabbi.id}.${extension(mimeType)}`, 'Remove Shivti Rabbi cover'))); rabbi.photoUrl = null; rabbi.updatedAt = new Date().toISOString(); await writeContent(content); invalidateRecordingDiscovery(); res.json({ rabbi: publicRabbi(rabbi) }); } catch (error) { console.error('rabbi photo removal failed', error.code || error.message); res.status(500).json({ error: 'Unable to remove Rabbi photo' }); } });
app.get('/api/rabbis/:id/photo', async (req, res) => { try { const content = await readContent(); const rabbi = findEntity(content.rabbis, req.params.id); if (!rabbi?.photoUrl) return res.status(404).end(); for (const mimeType of ['image/jpeg','image/png','image/webp']) { const bytes = await readStoredFile(`rabbis/${rabbi.id}.${extension(mimeType)}`); if (bytes) return res.type(mimeType).set('Cache-Control', 'public, max-age=300').send(bytes); } return res.status(404).end(); } catch (error) { console.error('rabbi photo load failed', error.code || error.message); return res.status(404).end(); } });
app.post('/api/admin/carousel-order', requireAdmin, async (req, res) => {
  const { id, neighbor, direction } = req.body || {};
  if (![1,-1].includes(direction) || !validId(id) || !validId(neighbor)) return res.status(400).json({error:'Invalid move'});
  try {
    await mutateContent(content => {
      const ordered = [...(content.carousel || [])].sort((a,b)=>(a.sortOrder || 0)-(b.sortOrder || 0));
      const index = ordered.findIndex(item=>item.id===id);
      const target = index + direction;
      if (index < 0 || ordered[target]?.id !== neighbor) throw new Error('order changed');
      [ordered[index],ordered[target]] = [ordered[target],ordered[index]];
      ordered.forEach((item,position)=>{item.sortOrder=position});
    });
    res.json({saved:true});
  } catch(error) { res.status(error.message==='order changed'?409:500).json({error:'Unable to move carousel item'}); }
});
app.get('/api/admin/carousel', requireAdmin, async (_req, res) => { try { const content = await readContent(); res.json({ carousel: [...(content.carousel || [])].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)) }); } catch { res.status(500).json({ error: 'Unable to load carousel' }); } });
app.post('/api/admin/carousel', requireAdmin, async (req, res) => { try { const content = await readContent(); content.carousel = content.carousel || []; const item = { id: newContentId('carousel'), title: String(req.body?.title || '').slice(0, 160), altText: String(req.body?.altText || req.body?.title || 'Shivti').slice(0, 160), subtitle: String(req.body?.subtitle || '').slice(0, 160), kind: ['live', 'upcoming', 'recording', 'custom'].includes(req.body?.kind) ? req.body.kind : 'custom', recordingId: req.body?.recordingId || null, coverUrl: safeCarouselLink(req.body?.coverUrl), link: safeCarouselLink(req.body?.link), countdownAt: req.body?.countdownAt || null, enabled: req.body?.enabled !== false, sortOrder: Number(req.body?.sortOrder ?? content.carousel.length), createdAt: new Date().toISOString() }; content.carousel.push(item); await writeContent(content); res.status(201).json({ item }); } catch { res.status(500).json({ error: 'Unable to create carousel item' }); } });
app.patch('/api/admin/carousel/:id', requireAdmin, async (req, res) => { try { const content = await readContent(); const item = findEntity(content.carousel || [], req.params.id); if (!item) return res.status(404).json({ error: 'Carousel item not found' }); const patch = { ...req.body, id: item.id, updatedAt: new Date().toISOString() }; if (patch.link !== undefined) patch.link = safeCarouselLink(patch.link); if (patch.coverUrl !== undefined) patch.coverUrl = safeCarouselLink(patch.coverUrl); if (patch.altText !== undefined) patch.altText = String(patch.altText).slice(0, 160); Object.assign(item, patch); await writeContent(content); res.json({ item }); } catch { res.status(500).json({ error: 'Unable to update carousel item' }); } });
app.post('/api/admin/carousel/:id/image', requireAdmin, upload.single('image'), async (req, res) => { try { const content = await readContent(); const item = findEntity(content.carousel || [], req.params.id); if (!item) return res.status(404).json({ error: 'Carousel item not found' }); if (!req.file || !allowedMimeTypes.has(req.file.mimetype)) return res.status(400).json({ error: 'Only JPEG, PNG, and WebP images are supported' }); if (!isValidImage(req.file.buffer, req.file.mimetype)) return res.status(400).json({ error: 'The uploaded file is not a valid image' }); const fileName = `carousel/${item.id}.${extension(req.file.mimetype)}`; await writeStoredFile(fileName, req.file.buffer, 'Update Shivti carousel image'); item.imageFile = fileName; item.imageMimeType = req.file.mimetype; item.coverUrl = null; item.updatedAt = new Date().toISOString(); await writeContent(content); res.json({ item }); } catch (error) { console.error('carousel image save failed', error.code || error.message); res.status(500).json({ error: 'Unable to save carousel image' }); } });
app.get('/api/carousel/:id/image', async (req, res) => { try { const content = await readContent(); const item = findEntity(content.carousel || [], req.params.id); if (!item?.imageFile) return res.status(404).end(); const bytes = await readStoredFile(item.imageFile); if (!bytes) return res.status(404).end(); return res.type(item.imageMimeType || path.extname(item.imageFile)).set('Cache-Control', 'public, max-age=300').send(bytes); } catch { return res.status(404).end(); } });
app.delete('/api/admin/carousel/:id', requireAdmin, async (req, res) => { try { const content = await readContent(); const item = findEntity(content.carousel || [], req.params.id); if (item?.imageFile) await deleteStoredFile(item.imageFile, 'Remove Shivti carousel image'); content.carousel = (content.carousel || []).filter((entry) => entry.id !== req.params.id); await writeContent(content); res.json({ deleted: true }); } catch { res.status(500).json({ error: 'Unable to delete carousel item' }); } });
app.post('/api/admin/categories', requireAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Category name is required' });
  try {
    const category = await mutateContent((content) => {
      const id = newContentId('category');
      const parentId = validateCategoryParent(content.categories, id, req.body.parentId);
      const calendar = normalizeCategoryCalendarSettings(req.body, {}, recordingTimeZone);
      const sortOrder = Number(req.body.sortOrder ?? content.categories.filter((item) => item.parentId === parentId).length);
      if (!Number.isFinite(sortOrder)) throw categoryValidationError('Sort order must be a number');
      const created = {
        id,
        name: name.slice(0, 100),
        description: String(req.body.description || '').slice(0, 500),
        parentId,
        ...calendar,
        folderIds: [],
        enabled: req.body.enabled !== false,
        sortOrder,
        createdAt: new Date().toISOString(),
      };
      content.categories.push(created);
      return created;
    });
    res.status(201).json({ category: publicCategory(category) });
  } catch (error) {
    const status = error.code === 'invalid_category' ? 400 : 500;
    res.status(status).json({ error: status === 400 ? error.message : 'Unable to create category' });
  }
});
app.post('/api/admin/categories/:id/image', requireAdmin, upload.single('image'), async (req, res) => {
  if (!req.file || !allowedMimeTypes.has(req.file.mimetype)) {
    return res.status(400).json({ error: 'Only JPEG, PNG, and WebP images are supported' });
  }
  if (!isValidImage(req.file.buffer, req.file.mimetype)) {
    return res.status(400).json({ error: 'The uploaded file is not a valid image' });
  }
  try {
    const version = crypto.randomUUID();
    const result = await mutateContent(async (content) => {
      const category = findEntity(content.categories, req.params.id);
      if (!category) return null;
      const previousFile = category.imageFile;
      const imageFile = `categories/${version}.${extension(req.file.mimetype)}`;
      await writeStoredFile(imageFile, req.file.buffer, 'Update Shivti category cover');
      category.imageFile = imageFile;
      category.imageUrl = `/api/categories/${encodeURIComponent(category.id)}/image?v=${version}`;
      category.updatedAt = new Date().toISOString();
      return { category, previousFile };
    });
    if (!result) return res.status(404).json({ error: 'Category not found' });
    if (result.previousFile) {
      await deleteStoredFile(result.previousFile, 'Remove replaced Shivti category cover').catch((error) => {
        console.error('category cover cleanup failed', error.code || error.message);
      });
    }
    return res.json({ category: publicCategory(result.category) });
  } catch (error) {
    console.error('category cover upload failed', error.code || error.message);
    return res.status(500).json({ error: 'Unable to save category cover' });
  }
});
app.patch('/api/admin/categories/:id', requireAdmin, async (req, res) => {
  try {
    if (req.body.name !== undefined && !String(req.body.name).trim()) return res.status(400).json({ error: 'Category name is required' });
    const category = await mutateContent((content) => {
      const current = findEntity(content.categories, req.params.id);
      if (!current) return null;
      const patch = {
        ...(req.body.name === undefined ? {} : { name: String(req.body.name).trim().slice(0, 100) }),
        ...(req.body.description === undefined ? {} : { description: String(req.body.description).slice(0, 500) }),
        ...(req.body.sortOrder === undefined ? {} : { sortOrder: Number(req.body.sortOrder) }),
        ...(req.body.enabled === undefined ? {} : { enabled: Boolean(req.body.enabled) }),
        ...(req.body.parentId === undefined ? {} : { parentId: req.body.parentId }),
        ...(req.body.folderIds === undefined ? {} : { folderIds: Array.isArray(req.body.folderIds) ? [...new Set(req.body.folderIds.filter(validId))] : [] }),
        ...Object.fromEntries(['calendarDate', 'calendarTime', 'timeZone'].filter((key) => Object.prototype.hasOwnProperty.call(req.body, key)).map((key) => [key, req.body[key]])),
      };
      if (patch.sortOrder !== undefined && !Number.isFinite(patch.sortOrder)) throw categoryValidationError('Sort order must be a number');
      const updated = updateCategory(content.categories, req.params.id, patch, recordingTimeZone);
      updated.updatedAt = new Date().toISOString();
      return updated;
    });
    if (!category) return res.status(404).json({ error: 'Category not found' });
    res.json({ category: publicCategory(category) });
  } catch (error) {
    const status = error.code === 'invalid_category' ? 400 : 500;
    res.status(status).json({ error: status === 400 ? error.message : 'Unable to update category' });
  }
});
app.delete('/api/admin/categories/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await mutateContent((content) => deleteCategoryAndPromoteChildren(content, req.params.id));
    if (!deleted) return res.status(404).json({ error: 'Category not found' });
    res.json({ deleted: true });
  } catch (error) {
    console.error('category delete failed', error.code || error.message);
    res.status(500).json({ error: 'Unable to delete category' });
  }
});
app.post('/api/admin/recording-categories', requireAdmin, async (req,res)=>{
  const {ids,categoryId}=req.body||{};
  if (!Array.isArray(ids)||!ids.length||ids.length>200||!ids.every(id=>typeof id==='string' && validId(id))||!(categoryId===null||validId(categoryId))) return res.status(400).json({error:'Select up to 200 shiurim and a category.'});
  try {
    await mutateContent(content=>{
      const category=content.categories.find(c=>c.id===categoryId);
      if(categoryId&&!category) throw new Error('missing');
      for(const id of new Set(ids)) content.recordings[id]={...content.recordings[id],categoryId,category:category?.name||null,updatedAt:new Date().toISOString()};
    });
    res.json({updated:new Set(ids).size});
  } catch(e){res.status(e.message==='missing'?400:500).json({error:'Assignments could not be saved.'});}
});
app.patch('/api/admin/recordings/:id', requireAdmin, async (req, res) => { if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid recording ID' }); if (req.body.featuredMode !== undefined && !['auto','pin','exclude'].includes(req.body.featuredMode)) return res.status(400).json({error:'Invalid featured setting'}); try { const recording = await mutateContent((content) => { const current = content.recordings[req.params.id] || {}; const allowed = ['description', 'rabbiId', 'categoryId', 'category', 'rabbiName', 'visible', 'featured', 'featuredMode', 'trending', 'new', 'sortOrder', 'shiurStartSeconds', 'shiurStartSource', 'shiurStartConfidence', 'shiurSkipEnabled', 'englishDate', 'hebrewDate', 'parshaName', 'parsha']; const patch = Object.fromEntries(allowed.filter((key) => Object.prototype.hasOwnProperty.call(req.body, key)).map((key) => [key, req.body[key]])); content.recordings[req.params.id] = { ...current, ...patch, title: req.body.title === undefined ? current.title : displayRecordingTitle(req.body.title, recordingTimeZone, hebcalIsrael), updatedAt: new Date().toISOString() }; return content.recordings[req.params.id]; }); res.json({ recording }); } catch (error) { console.error('recording metadata save failed', error.code || error.message); res.status(500).json({ error: 'Unable to save recording metadata' }); } });
async function getRecordingMetadata(drive, recordingId, options = {}) {
  const response = await drive.files.get({
    fileId: recordingId,
    fields: 'id,name,mimeType,size,videoMediaMetadata,parents,trashed',
    supportsAllDrives: false,
  }, options);
  const file = response.data;
  if (file.trashed || !isAudioFile(file)) throw Object.assign(new Error('Recording not available'), { code: 'RECORDING_UNAVAILABLE' });
  const known = discoveryCache && Date.now() - discoveryCache.createdAt < discoveryCacheTtlMs && discoveryCache.entries.some(entry => entry.file.id === recordingId);
  if (!known && !file.parents?.includes(folderId)) {
    let allowed = false;
    for (const parent of (file.parents || []).slice(0, 10)) {
      try { await assertFolderUnderRoot(parent); allowed = true; break; } catch {}
    }
    if (!allowed) throw Object.assign(new Error('Recording outside published library'), { code: 'RECORDING_UNAVAILABLE' });
  }
  return file;
}
const websiteAudioCache = createHotlineAudioCache(path.join(dataDirectory, 'website-audio'), { loadTimeoutMs: 120000, firstByteTimeoutMs: 20000, maxPending: 1, maxBytes: 96 * 1024 * 1024 });
function audioRequest(res) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, 20000);
  res.once('close', cancel);
  return {
    signal: controller.signal,
    connected: () => clearTimeout(timer),
    cleanup() { clearTimeout(timer); res.removeListener('close', cancel); },
  };
}
function recordingAudioError(error, res, message) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) { res.destroy(); return; }
  const status = error?.response?.status ?? error?.status;
  if (status === 416) {
    const contentRange = error.response?.headers?.['content-range'] ?? error.headers?.['content-range'];
    if (contentRange) res.set('Content-Range', contentRange);
    return res.status(416).json({ error: message });
  }
  if (status === 404 || error?.code === 'RECORDING_UNAVAILABLE') return res.status(404).json({ error: message });
  return res.status(503).set({ 'Retry-After': '5', 'Cache-Control': 'no-store' })
    .json({ error: 'Audio could not load. Please retry.' });
}
app.get('/api/recordings/:id', async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid recording ID' });
  const request = audioRequest(res);
  try {
    const drive = await getDrive();
    const range = req.get('range');
    const metadata = await getRecordingMetadata(drive, req.params.id, { signal: request.signal });
    if (['aac','m4a','m4b'].includes(fileExtension(metadata.name))) {
      request.connected(); // The shared conversion has its own bounded deadline.
      const token = {kind:'drive',id:req.params.id};
      const cached = await websiteAudioCache.open(token, async () => {
        websiteAudioConversionsInFlight++;
        try {
          await fsp.mkdir(dataDirectory, {recursive:true});
          const signal = AbortSignal.timeout(120000);
          const source = await openHotlineAudioSource(token, signal);
          const audio = await hotlineCompatibleAudio(source, 0, 1, signal);
          audio.stream.once('close', () => websiteAudioConversionsInFlight--);
          return audio;
        } catch (error) {
          websiteAudioConversionsInFlight--;
          throw error;
        }
      });
      if (!cached?.path) throw new Error('Audio conversion unavailable');
      if (res.destroyed) return;
      return res.type('audio/mpeg').sendFile(cached.path, {acceptRanges:true,cacheControl:false}, error=>{
        if (error) recordingAudioError(error, res, 'Unable to stream recording');
      });
    }
    const contentType = audioContentType(metadata);
    if (!contentType) return res.status(404).json({ error: 'Unable to stream recording' });

    const response = await drive.files.get(
      { fileId: req.params.id, alt: 'media', supportsAllDrives: false },
      { responseType: 'stream', signal: request.signal, headers: range ? { Range: range } : undefined },
    );
    request.connected();
    const headers = {
      'Accept-Ranges': response.headers['accept-ranges'] || 'bytes',
      'Cache-Control': 'private, max-age=300',
      'Content-Type': contentType,
      'Content-Disposition': 'inline',
    };
    const length = response.headers['content-length'];
    const contentRange = response.status === 206
      ? response.headers['content-range'] ?? requestedContentRange(range, Number(metadata.size))?.value
      : null;
    if (length) headers['Content-Length'] = String(length);
    else if (!range && metadata.size) headers['Content-Length'] = String(metadata.size);
    else if (response.status === 206) {
      const rangeDetails = requestedContentRange(range, Number(metadata.size));
      if (rangeDetails) headers['Content-Length'] = String(rangeDetails.length);
    }
    if (contentRange) headers['Content-Range'] = contentRange;
    res.status(response.status === 206 ? 206 : 200).set(headers);
    if (req.method === 'HEAD') { response.data.destroy(); return res.end(); }
    await pipeline(response.data, res);
  } catch (error) {
    if (res.destroyed && (error.code === 'ERR_STREAM_PREMATURE_CLOSE' || request.signal.aborted)) return;
    console.error('recording stream failed', driveErrorDetails(error));
    recordingAudioError(error, res, 'Unable to stream recording');
  } finally { request.cleanup(); }
});
app.get('/api/recordings/:id/download', async (req, res) => {
  // Older recording cards encoded the relative stream path as the ID.
  const id = req.params.id.replace(/^\/api\/recordings\//, '');
  if (!validId(id)) return res.status(400).json({ error: 'Invalid recording ID' });
  const request = audioRequest(res);
  try {
    if (/^(?:torahanytime|lakewood-reid)-\d+$/.test(id)) {
      // Only use an upstream URL from the server catalog, never from the client or CMS.
      const [catalog, content] = await Promise.all([getTorahAnytimeRecordings(), readContent()]);
      const item = catalog.find(recording => recording.id === id);
      if (!item || !importedMetadata(content, [item]).length ||
          content.rabbis.some(r => r.id === item.rabbiId && r.enabled === false)) {
        return res.status(404).json({ error: 'Recording not found' });
      }
      const url = new URL(item.streamUrl);
      if (url.protocol !== 'https:' || url.username || url.password) {
        return res.status(503).json({ error: 'Audio source unavailable' });
      }
      const audio = await openHotlineAudioSource({ kind: 'external', url: url.href }, request.signal);
      request.connected();
      const type = audio.contentType.split(';')[0].trim().toLowerCase();
      const extension = ({'audio/mp4':'m4a','audio/x-m4a':'m4a','audio/ogg':'ogg','audio/wav':'wav'})[type] || 'mp3';
      const stem = Array.from(String(item.title || id).replace(/[\\/:"*?<>|\x00-\x1f\x7f]/g, '_').replace(/\.(mp3|m4a|ogg|wav)$/i, '')).slice(0,100).join('');
      res.attachment(stem + '.' + extension).set({
        'Content-Type': type.startsWith('audio/') ? type : 'application/octet-stream',
        'Cache-Control': 'private, max-age=300',
      });
      if (req.method === 'HEAD') { audio.stream.destroy(); return res.end(); }
      await pipeline(audio.stream, res);
      return;
    }
    const drive = await getDrive();
    const metadata = await getRecordingMetadata(drive, id, { signal: request.signal });
    if (!isAudioFile(metadata)) return res.status(404).json({ error: 'Recording not found' });
    const contentType = audioContentType(metadata) || 'application/octet-stream';
    const fileName = (metadata.name || 'shivti-recording').replace(/[\\/]+/g, '_');
    const response = await drive.files.get(
      { fileId: id, alt: 'media', supportsAllDrives: false },
      { responseType: 'stream', signal: request.signal },
    );

    request.connected();
    // Express encodes non-Latin filenames and quotes safely for Content-Disposition.
    res.attachment(fileName).set({
      'Cache-Control': 'private, max-age=300',
      'Content-Type': contentType,

    });
    if (metadata.size) res.set('Content-Length', String(metadata.size));
    if (req.method === 'HEAD') { response.data.destroy(); return res.end(); }
    await pipeline(response.data, res);
  } catch (error) {
    if (res.destroyed && (error.code === 'ERR_STREAM_PREMATURE_CLOSE' || request.signal.aborted)) return;
    console.error('recording download failed', driveErrorDetails(error));
    recordingAudioError(error, res, 'Unable to download recording');
  } finally { request.cleanup(); }
});
app.get('/api/covers', async (_req, res) => { try { res.json(await readMapping()); } catch { res.status(500).json({ error: 'Unable to load Shiur covers' }); } });
app.get('/api/covers/:id', async (req, res) => { if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid Shiur ID' }); try { const mapping = await readMapping(); const cover = mapping[req.params.id]; if (req.query.format === 'image') { if (!cover) return res.status(404).end(); const bytes = await readStoredFile(`covers/${req.params.id}.${extension(cover.mimeType)}`); if (!bytes) return res.status(404).end(); return res.type(cover.mimeType).set('Cache-Control', 'private, max-age=300').send(bytes); } res.json({ cover: cover || null, fallback: !cover }); } catch (error) { console.error('cover load failed', error.code || error.message); res.status(500).json({ error: 'Unable to load Shiur cover', fallback: true }); } });
app.post('/api/covers/:id', requireAdmin, upload.single('image'), async (req, res) => { if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid Shiur ID' }); const file = req.file; if (!file || !allowedMimeTypes.has(file.mimetype)) return res.status(400).json({ error: 'A valid image is required' }); if (!isValidImage(file.buffer, file.mimetype)) return res.status(400).json({ error: 'The uploaded file is not a valid image' }); try { const mapping = await readMapping(); const previous = mapping[req.params.id]; if (previous) await deleteStoredFile(`covers/${req.params.id}.${extension(previous.mimeType)}`, 'Remove replaced Shivti recording cover'); const ext = extension(file.mimetype); await writeStoredFile(`covers/${req.params.id}.${ext}`, file.buffer, 'Update Shivti recording cover'); mapping[req.params.id] = { coverUrl: `/api/covers/${encodeURIComponent(req.params.id)}?format=image`, fileName: (file.originalname || `cover.${ext}`).slice(0, 160), mimeType: file.mimetype, updatedAt: new Date().toISOString() }; await writeMapping(mapping); res.json({ cover: mapping[req.params.id] }); } catch (error) { console.error('cover save failed', error.code || error.message); res.status(500).json({ error: 'Unable to save Shiur cover' }); } });
app.delete('/api/covers/:id', requireAdmin, async (req, res) => { if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid Shiur ID' }); try { const mapping = await readMapping(); const previous = mapping[req.params.id]; if (previous) { delete mapping[req.params.id]; await writeMapping(mapping); await deleteStoredFile(`covers/${req.params.id}.${extension(previous.mimeType)}`, 'Remove Shivti recording cover'); } res.json({ cover: null, fallback: true }); } catch (error) { console.error('cover removal failed', error.code || error.message); res.status(500).json({ error: 'Unable to remove Shiur cover' }); } });
app.post('/api/admin/login', (req, res) => { res.set('Cache-Control', 'no-store'); if (!adminOriginAllowed(req)) return res.status(403).json({ error: 'Untrusted admin origin' }); if (!adminLoginBudget.allowed()) return res.status(429).set('Retry-After', '900').json({ error: 'Too many login attempts. Try again later.' }); if (typeof req.body?.username !== 'string' || typeof req.body?.password !== 'string') return res.status(400).json({ error: 'Username and password are required' }); if (!adminConfigurationValid()) return res.status(503).json({ error: 'Admin authentication is not configured' }); if (!constantTimeEqual(req.body.username, process.env.ADMIN_USERNAME) || !constantTimeEqual(req.body.password, process.env.ADMIN_PASSWORD)) { adminLoginBudget.failed(); return res.status(401).json({ error: 'Invalid admin credentials' }); } const token = makeSession(process.env.ADMIN_USERNAME); res.set('Set-Cookie', `${cookieName}=${token}; Path=/; Max-Age=${sessionDurationSeconds}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`); res.json({ authenticated: true, sessionToken: token }); });
const chavruta = require('./chavruta').mountChavruta(app, verifySignalWireSignature);
app.use((error, _req, res, _next) => { if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Image must be smaller than 5 MB' }); console.error('backend request failed'); res.status(500).json({ error: 'Server error' }); });
async function refreshHotlinePreparedAudio() {
  const catalog = hotlineCatalogCache?.value;
  if (!catalog || hotlineSeeksInFlight || durationHydrationInFlight || hotlinePreparationInFlight
      || websiteAudioConversionsInFlight || !hasMaintenanceHeadroom()) return;
  const candidates = hotlinePreparationQueue(catalog).map(({ recording, shelf }) => {
    const token = decodeToken(audioTokenFor(recording, hotlineSecret()), hotlineSecret());
    return { token, shelf, key: hotlineAudioCache.keyFor(token), duration: Number(recording.durationSeconds) || 0 };
  });
  hotlinePreparationInFlight = true;
  try {
    const prepared = await hotlinePreparedAudio.prepareNext(candidates, async (token, signal) => {
      const source = await openHotlineAudioSource(token, signal, true);
      try {
        const audio = await hotlineCompatibleAudio(source, 0, 1, signal, true);
        return audio.stream;
      } catch (error) {
        source.stream.destroy();
        throw error;
      }
    });
    if (prepared) console.info('hotline audio prepared', { ...prepared, ...hotlinePreparedAudio.status() });
  } catch (error) {
    const code = error.code;
    const reason = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,35}$/.test(code)
      ? code : error.name === 'TimeoutError' ? 'timeout' : hotlineAudioError(error);
    console.warn('hotline audio preparation deferred', {
      source: error.preparationSource, duration: error.preparationSeconds, reason,
    });
  } finally { hotlinePreparationInFlight = false; }
}

function startMediaMaintenance() {
  let coversMigrated = false;
  let running = false;
  const refresh = async () => {
    if (running || hotlinePreparationInFlight || websiteAudioConversionsInFlight || !hasMaintenanceHeadroom()) return;
    running = true;
    try {
      await scheduleDurationHydration(await getRecordingDiscovery());
      if (!coversMigrated && !hotlinePreparationInFlight && !websiteAudioConversionsInFlight && hasMaintenanceHeadroom()) coversMigrated = await convertExistingRabbiCovers();
    } catch (error) {
      console.error('media maintenance failed', safeErrorCode(error));
    } finally {
      running = false;
    }
  };
  // Let the listening catalog warm before starting optional media work.
  setTimeout(refresh, 60_000).unref();
  setInterval(refresh, durationHydrationRefreshMs).unref();
}

if (require.main === module) {
  const server = app.listen(port, () => {
    console.log(`Shivti backend listening on ${port}`);
    startMediaMaintenance();
    chavruta?.start();
    if (isHotlineEnabled()) {
      startHotlineFailoverSetup();
      getHotlineCatalog().catch(() => {});
      hotlineMonitor.load().catch(() => {});
      setInterval(refreshHotlinePreparedAudio, 20_000).unref();
      setInterval(() => { getHotlineCatalog().catch(() => {}); hotlineMonitor.flush().catch(() => {}); }, 60_000).unref();
    }
  });

  if (isHotlineEnabled() && process.env.HOTLINE_REALTIME_PLAYBACK === 'true') {
    hotlineStream.attach(server);
    hotlineStreamEnabled = true;
  }

  Promise.all([initializeRecordingCalendar(), initializeHomeCalendar()]).catch((error) => {
    console.error('Unable to initialize recording calendar', error?.message || error);
  });
}

module.exports = { app, getTorahAnytimeRecordings };
