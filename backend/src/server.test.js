const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fsSync = require('node:fs');
const http = require('node:http');
const { Readable } = require('node:stream');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { google } = require('googleapis');
const { initializeRecordingCalendar } = require('./recording-date');
const { initializeHomeCalendar } = require('./home-calendar');
const { audioTokenFor, decodeToken, encodeToken, introAudioUrlForCall } = require('./hotline');

const originalGoogleAuth = google.auth.GoogleAuth;
const originalDrive = google.drive;
const driveFile = {
  id: 'drive-recording-1',
  parents: ['root-folder-123'],
  name: 'Drive Shiur 2026-11-03.mp3',
  mimeType: 'audio/mpeg',
  size: '1234',
  createdTime: '2026-11-03T12:00:00.000Z',
  modifiedTime: '2026-11-03T12:00:00.000Z',
  videoMediaMetadata: { durationMillis: '600000' },
};
let torahAnytimeAvailable = true;
let torahAnytimeServer;
let appServer;
let temporaryDirectory;

function startServer(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

function serverUrl(server) {
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

async function request(pathname, options) {
  const response = await fetch(`${serverUrl(appServer)}${pathname}`, options);
  return { response, body: await response.json() };
}

(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'shivti-server-test-'));
  process.env.DARCHEI_TORAH_DATA_DIR = temporaryDirectory;
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'test@example.com', private_key: 'test', project_id: 'test-project' });
  process.env.RECORDINGS_FOLDER_ID = 'root-folder-123';
  process.env.TORAHANYTIME_SPEAKER_ID = '1210';
  process.env.HOTLINE_ENABLED = 'true';
  process.env.SIGNALWIRE_SIGNING_KEY = 'test-hotline-signing-key';
  process.env.HOTLINE_PUBLIC_BASE_URL = 'https://darchei-torah.onrender.com';
  process.env.SIGNALWIRE_VOICE_WEBHOOK_URL = 'https://darchei-torah.onrender.com/api/hotline/voice';
  process.env.SIGNALWIRE_GATHER_WEBHOOK_URL = 'https://darchei-torah.onrender.com/api/hotline/gather';
  process.env.HOTLINE_INTRO_AUDIO_URL = 'https://example.com/shivti-intro.mp3';
  process.env.HOTLINE_INTRO_AUDIO_URL_ALT = 'https://example.com/shivti-intro-alt.mp3';

  const aacPath = path.join(temporaryDirectory, 'test.aac');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000',
    '-t', '70', '-c:a', 'aac', aacPath]);
  const wrappedPath = path.join(temporaryDirectory, 'wrapped.aac');
  execFileSync('ffmpeg', ['-v', 'error', '-i', aacPath, '-c:a', 'copy', '-f', 'mp4', wrappedPath]);
  const wrappedFile = { ...driveFile, size: String(fsSync.statSync(wrappedPath).size), id: 'wrapped-aac-1', name: 'Shmuz.aac', mimeType: 'audio/aac' };
  const aacFile = { ...driveFile, id: 'aac-recording-1', name: 'Nov 5 2026.aac', mimeType: 'audio/aac' };

  const lateFile = { ...aacFile, id: 'late-aac-recording' };
  const directFile = { ...driveFile, id: 'direct-range-recording', size: '10' };
  const unavailableFile = { ...directFile, id: 'unavailable-recording' };
  const slowFile = { ...aacFile, id: 'slow-aac-recording' };
  const slowBytes = await fs.readFile(aacPath);
  let releaseAudio;
  const remainingAudio = new Promise((resolve) => { releaseAudio = resolve; });
  google.auth.GoogleAuth = class {
    async getAccessToken() { return 'test-access-token'; }
  };
  google.drive = () => ({
    files: {
      list: async () => ({ data: { files: [driveFile] } }),
      get: async (request, options = {}) => {
        if (request.fileId === wrappedFile.id && options.headers?.Range) {
          const [start, end] = options.headers.Range.slice(6).split('-').map(Number);
          return { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${wrappedFile.size}` },
            data: fsSync.createReadStream(wrappedPath, { start, end }) };
        }
        if (request.fileId === 'outside-library-file') return { data: { ...driveFile, id: 'outside-library-file', parents: [] } };
        if (request.fileId === 'missing-recording') throw new Error('Audio source unavailable');
        if (request.fileId === unavailableFile.id) {
          if (request.alt === 'media') throw Object.assign(new Error('Temporary media failure'), { response: { status: 503 } });
          return { data: unavailableFile };
        }
        if (request.fileId === directFile.id) {
          if (request.alt !== 'media') return { data: directFile };
          const honored = options.headers?.Range === 'bytes=0-2';
          return { status: honored ? 206 : 200, headers: { 'content-length': honored ? '3' : '10' },
            data: Readable.from([Buffer.from(honored ? '012' : '0123456789')]) };
        }
        if (request.fileId === lateFile.id) return request.alt === 'media'
          ? { status: 200, headers: {}, data: Readable.from((async function* () {
            await new Promise(resolve => setTimeout(resolve, 2200));
            yield slowBytes;
          })()) } : { data: lateFile };
        if (request.fileId === slowFile.id) return request.alt === 'media'
          ? { status: 200, headers: {}, data: Readable.from((async function* () {
            const split = Math.floor(slowBytes.length * 0.85);
            yield slowBytes.subarray(0, split);
            await remainingAudio;
            yield slowBytes.subarray(split);
          })()) } : { data: slowFile };
        if (request.fileId === wrappedFile.id) return request.alt === 'media'
          ? { status: 200, headers: {}, data: fsSync.createReadStream(wrappedPath) } : { data: wrappedFile };
        if (request.fileId === aacFile.id) return request.alt === 'media'
          ? { status: 200, headers: {}, data: fsSync.createReadStream(aacPath) } : { data: aacFile };
        return request.alt === 'media'
        ? { status: 200, headers: {}, data: fsSync.createReadStream(path.join(__dirname, '../public/shivti-intro.mp3')) }
        : { data: driveFile };
      },
    },
  });

  const lecturePath = path.join(temporaryDirectory, 'slow-lecture.mp3');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=16000',
    '-t', '370', '-c:a', 'libmp3lame', '-q:a', '5', lecturePath]);
  const lecture = await fs.readFile(lecturePath);
  const savedLecturePath = path.join(temporaryDirectory, 'saved-lecture.mp3');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=460:sample_rate=24000',
    '-t', '620', '-c:a', 'libmp3lame', '-b:a', '32k', savedLecturePath]);
  let originRequests = 0;
  let releaseLecture;
  const lectureTail = new Promise(resolve => { releaseLecture = resolve; });
  let lectureRequests = 0;

  torahAnytimeServer = http.createServer((_request, response) => {
    if (_request.url === '/featured-lecture.mp3') {
      originRequests++;
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      fsSync.createReadStream(savedLecturePath).pipe(response);
      return;
    }
    if (_request.url === '/hotline-lecture.mp3') {
      lectureRequests++;
      setTimeout(async () => {
        response.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': lecture.length });
        response.write(lecture.subarray(0, Math.floor(lecture.length * 0.92)));
        await lectureTail;
        response.end(lecture.subarray(Math.floor(lecture.length * 0.92)));
      }, 3050);
      return;
    }
    if (!torahAnytimeAvailable) {
      response.statusCode = 503;
      return response.end('unavailable');
    }
    response.setHeader('content-type', 'application/json');
    if (_request.url.includes('/speakers/657/lectures')) return response.end(JSON.stringify({ resultsCount: 1, lecture: [{ id: 490572, speaker: 657, title: 'Olam HaKavod #20', audio_url: 'https://audio.example/olam.mp3', duration: 1243, date_recorded: '2026-11-10' }] }));
    response.end(JSON.stringify({
      resultsCount: 1,
      lecture: [{
        id: 1210,
        title: 'Pfeifer Shiur',
        audio_url: 'https://audio.example/pfeifer.mp3',
        duration: 600,
        date_recorded: '2026-11-03',
      }],
    }));
  });
  await startServer(torahAnytimeServer);
  process.env.TORAHANYTIME_API_URL = `${serverUrl(torahAnytimeServer)}`;

  await initializeRecordingCalendar();
  await initializeHomeCalendar();
  const featuredLecture = { id: 'torahanytime-featured-fixture', source: 'torahanytime', durationSeconds: 620,
    streamUrl: serverUrl(torahAnytimeServer) + '/featured-lecture.mp3' };
  const preparedModule = require('./hotline-prepared-audio');
  const realCreatePreparedAudio = preparedModule.createPreparedAudio;
  const preparedFixture = realCreatePreparedAudio(path.join(temporaryDirectory, 'prepared'), { reserveBytes: 0 });
  const featuredSource = { kind: 'external', url: featuredLecture.streamUrl };
  const featuredKey = require('./hotline-audio-cache').createHotlineAudioCache(temporaryDirectory).keyFor(featuredSource);
  await preparedFixture.prepareNext([{ key: featuredKey, token: featuredSource, duration: 620 }],
    async () => fsSync.createReadStream(savedLecturePath));
  preparedModule.createPreparedAudio = () => preparedFixture;
  ({ app } = require('./server'));
  preparedModule.createPreparedAudio = realCreatePreparedAudio;
  appServer = http.createServer(app);
  await startServer(appServer);

  const introResponse = await fetch(`${serverUrl(appServer)}/shivti-intro.mp3`);
  assert.equal(introResponse.status, 200);
  assert.match(introResponse.headers.get('content-type') || '', /^audio\/mpeg/);
  assert.ok((await introResponse.arrayBuffer()).byteLength > 0);
  const alternateIntroResponse = await fetch(`${serverUrl(appServer)}/shivti-intro-alt.mp3`);
  assert.equal(alternateIntroResponse.status, 200);
  assert.match(alternateIntroResponse.headers.get('content-type') || '', /^audio\/mpeg/);
  assert.ok((await alternateIntroResponse.arrayBuffer()).byteLength > 0);

  const directUrl = serverUrl(appServer) + '/api/recordings/' + directFile.id;
  const partial = await fetch(directUrl, { headers: { Range: 'bytes=0-2' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 0-2/10');
  assert.equal(await partial.text(), '012');
  const ignoredRange = await fetch(directUrl, { headers: { Range: 'bytes=5-8' } });
  assert.equal(ignoredRange.status, 200);
  assert.equal(ignoredRange.headers.get('content-range'), null);
  assert.equal(await ignoredRange.text(), '0123456789');
  const unavailable = await request('/api/recordings/' + unavailableFile.id);
  assert.equal(unavailable.response.status, 503);
  assert.equal(unavailable.response.headers.get('retry-after'), '5');
  const late = await fetch(serverUrl(appServer) + '/api/recordings/' + lateFile.id,
    { headers: { Range: 'bytes=0-2047' } });
  assert.equal(late.status, 206, 'A valid transcoder that takes over 2 seconds must not look missing');
  assert.equal((await late.arrayBuffer()).byteLength, 2048);
  const outsideStream = await request('/api/recordings/outside-library-file');
  assert.equal(outsideStream.response.status, 404);
  const outsideDownload = await request('/api/recordings/outside-library-file/download');
  assert.equal(outsideDownload.response.status, 404);
  const evilAdmin = await request('/api/admin/content', { headers: { Origin: 'https://evil.example' } });
  assert.equal(evilAdmin.response.status, 403);
  assert.equal(evilAdmin.response.headers.get('access-control-allow-credentials'), null);
  const trustedPublic = await request('/health', { headers: { Origin: 'https://shivtitorah.com', 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(trustedPublic.response.headers.get('access-control-allow-origin'), 'https://shivtitorah.com');
  assert.equal(trustedPublic.response.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(trustedPublic.response.headers.get('x-content-type-options'), 'nosniff');
  process.env.ADMIN_USERNAME = 'test-admin';
  process.env.ADMIN_PASSWORD = 'test-password';
  process.env.ADMIN_SESSION_SECRET = 'category-cover-test-session-secret';
  const jsonHeaders = { 'Content-Type': 'application/json' };
  const login = await request('/api/admin/login', {
    method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(login.response.status, 200);
  const headers = { Authorization: `Bearer ${login.body.sessionToken}` };
  const created = await request('/api/admin/categories', {
    method: 'POST', headers: { ...jsonHeaders, ...headers }, body: JSON.stringify({ name: 'Artwork test' }),
  });
  assert.equal(created.response.status, 201);
  const uploadPath = `/api/admin/categories/${created.body.category.id}/image`;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK6sAAAAASUVORK5CYII=', 'base64');
  const upload = (bytes, authHeaders) => {
    const data = new FormData();
    data.append('image', new Blob([bytes], { type: 'image/png' }), 'cover.png');
    return request(uploadPath, { method: 'POST', headers: authHeaders, body: data });
  };
  assert.equal((await upload(png)).response.status, 401);
  assert.equal((await upload('invalid', headers)).response.status, 400);
  const firstCover = await upload(png, headers);
  const replacement = await upload(png, headers);
  assert.equal(firstCover.response.status, 200);
  assert.equal(replacement.response.status, 200);
  assert.notEqual(firstCover.body.category.imageUrl, replacement.body.category.imageUrl);
  const catalog = await request('/api/categories');
  const category = catalog.body.categories.find((item) => item.id === created.body.category.id);
  assert.equal(category.imageUrl, replacement.body.category.imageUrl);
  const cover = await fetch(`${serverUrl(appServer)}${category.imageUrl}`);
  assert.equal(cover.status, 200);
  assert.equal(cover.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), png);
  assert.equal((await request(`/api/admin/categories/${category.id}`, { method: 'DELETE', headers })).response.status, 200);

  const rabbiPhotoPath = '/api/admin/rabbis/torahanytime-rabbi-657/photo';
  const uploadRabbiCover = async (authHeaders) => {
    const data = new FormData(); data.append('image', new Blob([png], { type: 'image/png' }), 'rabbi.png');
    return request(rabbiPhotoPath, { method: 'POST', headers: authHeaders, body: data });
  };
  assert.equal((await uploadRabbiCover()).response.status, 401);
  const firstRabbiCover = await uploadRabbiCover(headers);
  const secondRabbiCover = await uploadRabbiCover(headers);
  assert.equal(secondRabbiCover.response.status, 200, 'Imported profiles support existing Admin uploads');
  assert.notEqual(firstRabbiCover.body.rabbi.photoUrl, secondRabbiCover.body.rabbi.photoUrl);
  const uploadedPhoto = await fetch(`${serverUrl(appServer)}${secondRabbiCover.body.rabbi.photoUrl}`);
  assert.equal(uploadedPhoto.status, 200);
  assert.equal(uploadedPhoto.headers.get('content-type'),'image/jpeg');
  const jpegBytes=Buffer.from(await uploadedPhoto.arrayBuffer());
  assert.equal(jpegBytes.subarray(0,3).toString('hex'),'ffd8ff');

  // Proactive hotline warmup must see the same outage used by the fallback checks.
  torahAnytimeAvailable = false;
  const hotlineUrl = 'https://darchei-torah.onrender.com/api/hotline/voice';
  const hotlineParams = { CallSid: 'CA123', From: '+12025550123' };
  const hotlineSignatureData = Object.keys(hotlineParams).sort().reduce((result, key) => `${result}${key}${hotlineParams[key]}`, hotlineUrl);
  const hotlineSignature = crypto.createHmac('sha1', process.env.SIGNALWIRE_SIGNING_KEY).update(hotlineSignatureData).digest('base64');
  const hotlineResponse = await fetch(`${serverUrl(appServer)}/api/hotline/voice`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-SignalWire-Signature': hotlineSignature,
    },
    body: new URLSearchParams(hotlineParams),
  });
  assert.equal(hotlineResponse.status, 200);
  const voiceBody = await hotlineResponse.text();
  const thirdIntroUrl = 'https://darchei-torah.onrender.com/shivti-intro-third.mp3';
  const expectedIntro = (callSid, alternate = process.env.HOTLINE_INTRO_AUDIO_URL_ALT) => introAudioUrlForCall(process.env.HOTLINE_INTRO_AUDIO_URL, alternate, callSid, [thirdIntroUrl]);
  const thirdResponse = await fetch(`${serverUrl(appServer)}/shivti-intro-third.mp3`);
  assert.equal(thirdResponse.status, 200);
  assert.match(thirdResponse.headers.get('content-type'), /^audio\/mpeg/);
  assert.ok((await thirdResponse.arrayBuffer()).byteLength > 0);
  const introToken = decodeToken(decodeURIComponent(voiceBody.match(/<Play>[^<]+\/api\/hotline\/audio\/([^/<]+)\/audio.mp3<\/Play>/)[1]), process.env.SIGNALWIRE_SIGNING_KEY);
  assert.equal(introToken.url, expectedIntro('CA123'));
  assert.ok(voiceBody.indexOf('<Gather') < voiceBody.indexOf('<Play>'));
  assert.ok(voiceBody.indexOf('<Play>') < voiceBody.indexOf('Welcome to Shivti Torah.'));
  async function voiceIntroFor(callSid) {
    const params = { CallSid: callSid };
    const signatureData = Object.keys(params).sort().reduce((result, key) => `${result}${key}${params[key]}`, hotlineUrl);
    const signature = crypto.createHmac('sha1', process.env.SIGNALWIRE_SIGNING_KEY).update(signatureData).digest('base64');
    const response = await fetch(`${serverUrl(appServer)}/api/hotline/voice`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-SignalWire-Signature': signature,
      },
      body: new URLSearchParams(params),
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    const token = decodeToken(decodeURIComponent(body.match(/<Play>[^<]+\/api\/hotline\/audio\/([^/<]+)\/audio.mp3<\/Play>/)[1]), process.env.SIGNALWIRE_SIGNING_KEY);
    return { body, token };
  }
  const alternateIntro = await voiceIntroFor('CA-A');
  assert.equal(alternateIntro.token.url, expectedIntro('CA-A'));
  const retryIntro = await voiceIntroFor('CA-A');
  assert.equal(retryIntro.token.url, alternateIntro.token.url, 'Webhook retries keep the same intro assignment');
  process.env.HOTLINE_INTRO_AUDIO_URL_ALT = 'http://example.com/invalid-alt.mp3';
  const fallbackIntro = await voiceIntroFor('CA-A');
  assert.equal(fallbackIntro.token.url, expectedIntro('CA-A'));
  process.env.HOTLINE_INTRO_AUDIO_URL_ALT = 'https://example.com/shivti-intro-alt.mp3';
  async function phoneStep(xml, digit, signatureOverride) {
    const action = xml.match(/<Gather[^>]+action="([^"]+)"/)[1].replace(/&amp;/g, '&');
    const parsed = new URL(action);
    const params = { ...hotlineParams, ...(digit === undefined ? {} : { Digits: digit }) };
    const data = Object.keys(params).sort().reduce((value, key) => `${value}${key}${params[key]}`, action);
    const signature = crypto.createHmac('sha1', process.env.SIGNALWIRE_SIGNING_KEY).update(data).digest('base64');
    const response = await fetch(`${serverUrl(appServer)}${parsed.pathname}${parsed.search}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-SignalWire-Signature': signatureOverride || signature }, body: new URLSearchParams(params),
    });
    return { status: response.status, xml: await response.text() };
  }
  assert.equal((await phoneStep(voiceBody, '3', 'invalid')).status, 403);
  let menu = await phoneStep(voiceBody, '2');
  assert.equal(menu.status, 200);
  assert.match(menu.xml, /<Gather/);
  for (const key of ['9', undefined, '#', '8', '7', '*', '0', '6']) {
    menu = await phoneStep(menu.xml, key);
    assert.equal(menu.status, 200);
    assert.match(menu.xml, /<Gather/);
  }
  const mainAction = voiceBody.match(/<Gather[^>]+action="([^"]+)"/)[1].replace(/&amp;/g, '&');
  const mainMenuState = decodeToken(new URL(mainAction).searchParams.get('state'), process.env.SIGNALWIRE_SIGNING_KEY);
  const hasHoliday = mainMenuState.holidays.length > 0;
  if (hasHoliday) {
    const holidayMenu = await phoneStep(voiceBody, '5');
    assert.equal(holidayMenu.status, 200);
    const holidayAction = holidayMenu.xml.match(/<Gather[^>]+action="([^"]+)"/)[1].replace(/&amp;/g, '&');
    const holidayState = decodeToken(new URL(holidayAction).searchParams.get('state'), process.env.SIGNALWIRE_SIGNING_KEY);
    assert.equal(holidayState.mode, 'list');
    assert.equal(holidayState.list.shelf.kind, 'holiday');
  }
  const rabbiLookup = await phoneStep(voiceBody, '2');
  const rabbiDirectory = await phoneStep(rabbiLookup.xml, '#');
  const rabbiList = await phoneStep(rabbiDirectory.xml, '2');
  const rabbiRecordings = await phoneStep(rabbiList.xml, '1');
  menu = await phoneStep(rabbiRecordings.xml, '1');
  assert.match(menu.xml, /Now playing/);
  const seek = await phoneStep(menu.xml, '3');
  const seekUrl = new URL(seek.xml.match(/<Play>([^<]+)<\/Play>/)[1]);
  const seekResponse = await fetch(`${serverUrl(appServer)}${seekUrl.pathname}`);
  assert.match(seekResponse.headers.get('content-type'), /^audio\/mpeg/);
  await seekResponse.arrayBuffer();
  const statusUrl = 'https://darchei-torah.onrender.com/api/hotline/status';
  const completion = { ...hotlineParams, CallStatus: 'completed', Timestamp: new Date(Date.now() - 59_000).toUTCString(), CallDuration: '60' };
  const completionData = Object.keys(completion).sort().reduce((result, key) => `${result}${key}${completion[key]}`, statusUrl);
  const completionSignature = crypto.createHmac('sha1', process.env.SIGNALWIRE_SIGNING_KEY).update(completionData).digest('base64');
  const completed = await fetch(`${serverUrl(appServer)}/api/hotline/status`, {
    method: 'POST', headers: {
      'Content-Type': 'application/x-www-form-urlencoded', 'X-SignalWire-Signature': completionSignature,
    }, body: new URLSearchParams(completion),
  });
  assert.equal(completed.status, 204);
  const diagnostics = await request('/api/admin/hotline-status', { headers });
  assert.equal(diagnostics.body.completions, 1);
  assert.equal(diagnostics.body.completionBookmarks, 1);
  assert.equal(diagnostics.body.timings.answerWebhook.count, 4);
  assert.equal(diagnostics.body.timings.seekFirstByte.count, 1);
  const health = await fetch(`${serverUrl(appServer)}/api/hotline/health`);
assert.equal((await health.json()).version, 41);
  const numberedDetails = await request(`/api/recording-details/${driveFile.id}`);
  assert.match(numberedDetails.body.recording.shiurNumber, /^\d{4,9}$/);
  const sameDetails = await request(`/api/recording-details/${driveFile.id}`);
  assert.equal(sameDetails.body.recording.shiurNumber, numberedDetails.body.recording.shiurNumber);
  const diagnosticResponse = await fetch(`${serverUrl(appServer)}/api/admin/hotline-status`);
  assert.equal(diagnosticResponse.status, 401);


  torahAnytimeAvailable = false;
  const laterMenuUrl = 'https://darchei-torah.onrender.com/api/hotline/gather';
  const laterMenuParams = { CallSid: 'CA123', Digits: '0' };
  const laterMenuSignatureData = Object.keys(laterMenuParams).sort().reduce((result, key) => `${result}${key}${laterMenuParams[key]}`, laterMenuUrl);
  const laterMenuSignature = crypto.createHmac('sha1', process.env.SIGNALWIRE_SIGNING_KEY).update(laterMenuSignatureData).digest('base64');
  const laterMenuResponse = await fetch(`${serverUrl(appServer)}/api/hotline/gather`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-SignalWire-Signature': laterMenuSignature,
    },
    body: new URLSearchParams(laterMenuParams),
  });
  assert.equal(laterMenuResponse.status, 200);
  assert.doesNotMatch(await laterMenuResponse.text(), /<Play>https:\/\/example\.com\/shivti-intro\.mp3<\/Play>/);

  const warmToken = audioTokenFor(driveFile, process.env.SIGNALWIRE_SIGNING_KEY);
  const warmAudio = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${warmToken}`);
  await warmAudio.arrayBuffer();
  const offsetToken = audioTokenFor({ id: driveFile.id }, process.env.SIGNALWIRE_SIGNING_KEY, 1);
  const offsetAudioResponse = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${encodeURIComponent(offsetToken)}`);
  assert.equal(offsetAudioResponse.status, 200);
  assert.match(offsetAudioResponse.headers.get('content-type') || '', /^audio\/mpeg/);
  const offsetAudio = Buffer.from(await offsetAudioResponse.arrayBuffer());
  assert.ok(offsetAudio.length > 0);
  const originalAudio = await fs.readFile(path.join(__dirname, '../public/shivti-intro.mp3'));
  assert.ok(originalAudio.length > 0);
  const resumedFile = path.join(temporaryDirectory, 'resumed.mp3');
  await fs.writeFile(resumedFile, offsetAudio);
  assert.ok(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', resumedFile], { encoding: 'utf8' })) > 0, 'Resumed audio remains decodable');

  const playFeatured = (offset, originalSource) => {
    const token = audioTokenFor(featuredLecture, process.env.SIGNALWIRE_SIGNING_KEY, offset, 'fixture-call', 1, originalSource);
    return serverUrl(appServer) + '/api/hotline/audio/' + token + '/audio.mp3';
  };
  const featuredUrl = playFeatured(4);
  const featuredHead = await fetch(featuredUrl, { method: 'HEAD' });
  assert.equal(featuredHead.status, 200);
  assert.equal(featuredHead.headers.get('accept-ranges'), 'bytes');
  const featuredRange = await fetch(featuredUrl, { headers: { Range: 'bytes=0-511' } });
  assert.equal(featuredRange.status, 206);
  assert.match(featuredRange.headers.get('content-range'), /^bytes 0-511\//);
  assert.equal((await featuredRange.arrayBuffer()).byteLength, 512);
  const featuredAudio = await fetch(featuredUrl);
  const featuredPart = Buffer.from(await featuredAudio.arrayBuffer());
  assert.equal(featuredPart.length, Number(featuredHead.headers.get('content-length')));
  await fs.writeFile(resumedFile, featuredPart);
  const durationOf = () => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', resumedFile], { encoding: 'utf8' }));
  assert.ok(Math.abs(durationOf() - 600) < 0.5);
  await fs.writeFile(resumedFile, Buffer.from(await (await fetch(playFeatured(604))).arrayBuffer()));
  assert.ok(Math.abs(durationOf() - 16) < 0.5, 'The second section starts where the first ended');
  assert.equal(originRequests, 0);
  const originPart = await fetch(playFeatured(4, true));
  assert.match(originPart.headers.get('content-type'), /^audio\/mpeg/);
  await fs.writeFile(resumedFile, Buffer.from(await originPart.arrayBuffer()));
  assert.ok(Math.abs(durationOf() - 600) < 0.5, 'Fallback still sends a bounded playable section');
  assert.equal(originRequests, 1);

  const unknownDuration = audioTokenFor(
    { ...featuredLecture, durationSeconds: undefined, mimeType: 'audio/mpeg' }, process.env.SIGNALWIRE_SIGNING_KEY,
    4, 'unknown-duration-fixture', 1, true,
  );
  const unknownPart = await fetch(serverUrl(appServer) + '/api/hotline/audio/' + unknownDuration + '/audio.mp3');
  assert.match(unknownPart.headers.get('content-type'), /^audio\/mpeg/);
  await fs.writeFile(resumedFile, Buffer.from(await unknownPart.arrayBuffer()));
  assert.ok(Math.abs(durationOf() - 600) < 0.5, 'A missing duration still produces a bounded section');

  const concurrentToken = audioTokenFor({ id: driveFile.id }, process.env.SIGNALWIRE_SIGNING_KEY, 2);
  const concurrentAudio = await Promise.all(Array.from({ length: 3 }, async () => {
    const response = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${concurrentToken}`);
    assert.equal(response.status, 200);
    assert.ok((await response.arrayBuffer()).byteLength > 10000);
    return response.headers.get('content-type');
  }));
  assert.ok(concurrentAudio.every((type) => /^audio\/mpeg/.test(type)), 'Concurrent seeks return phone-ready audio');

  const beyondEndToken = audioTokenFor({ id: driveFile.id }, process.env.SIGNALWIRE_SIGNING_KEY, 999999);
  const beyondEnd = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${beyondEndToken}`);
  assert.equal(beyondEnd.status, 200);
  assert.match(beyondEnd.headers.get('content-type'), /^audio\/mpeg/);
  await beyondEnd.arrayBuffer();

  const aacToken = audioTokenFor(aacFile, process.env.SIGNALWIRE_SIGNING_KEY);
  const aac = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${aacToken}`);
  assert.match(aac.headers.get('content-type'), /^audio\/mpeg/);
  const fullMp3 = Buffer.from(await aac.arrayBuffer());
  const mp3Path = path.join(temporaryDirectory, 'converted.mp3');
  await fs.writeFile(mp3Path, fullMp3);
  const mp3Duration = (file) => Number(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
  ], { encoding: 'utf8' }));
  assert.ok(Math.abs(mp3Duration(mp3Path) - 70) < 1, 'AAC must be converted to its full length');
  const aacSeekToken = audioTokenFor(aacFile, process.env.SIGNALWIRE_SIGNING_KEY, 30);
  const aacSeek = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${aacSeekToken}`);
  assert.match(aacSeek.headers.get('content-type'), /^audio\/mpeg/);
  const seekMp3 = Buffer.from(await aacSeek.arrayBuffer());
  assert.ok(seekMp3.length > 1000);
  await fs.writeFile(mp3Path, seekMp3);
  assert.ok(Math.abs(mp3Duration(mp3Path) - 40) < 1, 'Seek should play the complete remaining AAC audio');
  for (const [rate, expectedDuration] of [[1.5, 40 / 1.5], [0.75, 40 / 0.75], [1, 65]]) {
    const speedToken = audioTokenFor(aacFile, process.env.SIGNALWIRE_SIGNING_KEY, rate === 1 ? 5 : 30, `speed-${rate}`, rate);
    const response = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${speedToken}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^audio\/mpeg/);
    await fs.writeFile(mp3Path, Buffer.from(await response.arrayBuffer()));
    assert.ok(Math.abs(mp3Duration(mp3Path) - expectedDuration) < 1, `${rate} speed must change actual audio duration`);
  }
  // The origin takes longer than the old connection cutoff, then holds the
  // last part of the lecture. Every jump must work before that tail arrives.
  const lectureSource = { id: 'torahanytime-test', source: 'torahanytime',
    streamUrl: serverUrl(torahAnytimeServer) + '/hotline-lecture.mp3' };
  const pendingJumps = [];
  const oldDecoder = process.env.FFMPEG_PATH;
  process.env.FFMPEG_PATH = '/missing-decoder-for-native-mp3-test';
  try {
    for (const second of [4, 64, 304, 244, 4]) {
      const token = audioTokenFor(lectureSource, process.env.SIGNALWIRE_SIGNING_KEY, second);
      const response = await fetch(serverUrl(appServer) + '/api/hotline/audio/' + token, { signal: AbortSignal.timeout(9000) });
      assert.match(response.headers.get('content-type'), /^audio\/mpeg/);
      pendingJumps.push({ second, body: response.arrayBuffer() });
    }
    assert.equal(lectureRequests, 1, 'An initial play and repeated skips share the same download');
  } finally {
    releaseLecture();
    if (oldDecoder === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = oldDecoder;
  }
  for (const { second, body } of pendingJumps) {
    const bytes = Buffer.from(await body);
    assert.deepEqual(bytes, lecture.subarray(lecture.length - bytes.length), 'A jump returns original MP3 frames');
    await fs.writeFile(mp3Path, bytes);
    // Decode the remaining samples. A VBR suffix no longer contains the
    // file-level duration tag, so ffprobe bitrate estimates are unsuitable.
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', mp3Path, '-f', 's16le', '-ac', '1', '-ar', '8000', '-'],
      { maxBuffer: 8 * 1024 * 1024 });
    assert.ok(Math.abs(pcm.length / 16000 - (370 - second)) < 0.3, 'Playback starts at the requested second');
  }
  const invalidRate = encodeToken({ kind: 'drive', id: aacFile.id, rate: 100 }, process.env.SIGNALWIRE_SIGNING_KEY);
  assert.equal((await fetch(`${serverUrl(appServer)}/api/hotline/audio/${invalidRate}`)).status, 404);

  const slowToken = audioTokenFor(slowFile, process.env.SIGNALWIRE_SIGNING_KEY);
  const slowPlay = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${slowToken}`);
  const slowSeekToken = audioTokenFor(slowFile, process.env.SIGNALWIRE_SIGNING_KEY, 30);
  let slowSeek, slowFast;
  try {
    slowSeek = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${slowSeekToken}`, {
      signal: AbortSignal.timeout(3500),
    });
    const coldSpeed = audioTokenFor(slowFile, process.env.SIGNALWIRE_SIGNING_KEY, 0, 'uncached-speed', 1.5);
    slowFast = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${coldSpeed}`, { signal: AbortSignal.timeout(3500) });
    assert.match(slowFast.headers.get('content-type'), /^audio\/mpeg/, 'Uncached speed changes start before download completes');
    assert.match(slowSeek.headers.get('content-type'), /^audio\/mpeg/,
      'A skip must send playable audio while the full source is still downloading');
  } finally {
    releaseAudio();
  }
  await slowPlay.arrayBuffer();
  await fs.writeFile(mp3Path, Buffer.from(await slowFast.arrayBuffer()));
  assert.ok(Math.abs(mp3Duration(mp3Path) - 70 / 1.5) < 1);
  const segment = Buffer.from(await slowSeek.arrayBuffer());
  assert.ok(segment.length > 1000);
  await fs.writeFile(mp3Path, segment);
  assert.ok(Math.abs(mp3Duration(mp3Path) - 40) < 1);
  const continuationToken = audioTokenFor(slowFile, process.env.SIGNALWIRE_SIGNING_KEY, 42);
  const continuation = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${continuationToken}`);
  await fs.writeFile(mp3Path, Buffer.from(await continuation.arrayBuffer()));
  assert.ok(Math.abs(mp3Duration(mp3Path) - 28) < 1);

  const wrappedToken = audioTokenFor(wrappedFile, process.env.SIGNALWIRE_SIGNING_KEY);
  const wrappedAudio = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${wrappedToken}`);
  assert.match(wrappedAudio.headers.get('content-type'), /^audio\/mpeg/);
  await fs.writeFile(mp3Path, Buffer.from(await wrappedAudio.arrayBuffer()));
  assert.ok(Math.abs(mp3Duration(mp3Path) - 70) < 1, 'AAC in a container with its index at the end must play fully');

  const missingToken = audioTokenFor({ id: 'missing-recording' }, process.env.SIGNALWIRE_SIGNING_KEY);
  const missingAudio = await fetch(`${serverUrl(appServer)}/api/hotline/audio/${missingToken}`);
  assert.equal(missingAudio.status, 200);
  assert.match(missingAudio.headers.get('content-type'), /audio\/wav/);
  assert.equal(Buffer.from(await missingAudio.arrayBuffer()).toString('ascii', 0, 4), 'RIFF');

  let result = await request('/api/home');
  assert.equal(result.response.status, 200);
  assert.ok(result.body.recordings.some((recording) => recording.id === 'drive-recording-1'));
  assert.ok(result.body.recordings.some((recording) => recording.id === 'torahanytime-1210'), 'Cached external recordings remain available during an upstream outage');
  result = await request('/api/recordings');
  assert.equal(result.response.status, 200);
  assert.ok(result.body.recordings.some((recording) => recording.id === 'drive-recording-1'));

  torahAnytimeAvailable = true;
  result = await request('/api/home');
  assert.equal(result.response.status, 200);
  assert.ok(result.body.recordings.some((recording) => recording.id === 'torahanytime-1210'));
  result = await request('/api/recordings');
  assert.equal(result.response.status, 200);
  assert.ok(result.body.recordings.some((recording) => recording.id === 'drive-recording-1'));
  assert.ok(result.body.recordings.some((recording) => recording.id === 'torahanytime-1210'));

  const imported = result.body.recordings.find(r => r.id === 'torahanytime-490572');
  assert.equal(imported.coverUrl, secondRabbiCover.body.rabbi.photoUrl, 'Public recording lists use the Admin cover');
  const seriesFolder = await request('/api/recordings/folder/kestenbaum-olam-hakavod');
  assert.equal(seriesFolder.body.recordings[0].coverUrl, imported.coverUrl);
  const details = await request('/api/recording-details/torahanytime-490572');
  assert.equal(details.body.recording.coverUrl, imported.coverUrl, 'Detail pages/player use the same cover');
  const overview = await request('/api/rabbis/torahanytime-rabbi-657?overview=1');
  assert.equal(overview.body.latestRecordings[0].coverUrl, imported.coverUrl);
  const search = await request('/api/search?q=Olam');
  assert.equal(search.body.results[0].coverUrl, imported.coverUrl);
  assert.equal((await request(rabbiPhotoPath, { method: 'DELETE', headers })).response.status, 200);
  assert.equal((await request('/api/recording-details/torahanytime-490572')).body.recording.coverUrl, null, 'Removing the cover applies to imported classes too');

  const holidayFolders = require('./holiday-matching');
  for (const folder of ['Chanookah 5787','חֲנֻכָּה','Hanukah']) {
    const sample={title:'Class 3',folderPath:[{name:folder},{name:'5787'}]};
    assert.equal(holidayFolders.matchesHolidayRecording(sample,'Chanukah'),true);
    assert.equal(holidayFolders.matchesHolidayRecording(sample,'Purim'),false);
  }
  const nav=await request('/api/categories/topic-root-holidays?navigation=1');
  assert.ok(nav.body.subcategories.length>1);
  assert.equal(nav.body.recordings,undefined);
  const destination=await request('/api/admin/categories',{method:'POST',headers:{...jsonHeaders,...headers},body:JSON.stringify({name:'Mixed library'})});
  const categoryId=destination.body.category.id;
  const ids=[driveFile.id,imported.id];
  assert.deepEqual((await request('/api/categories/'+categoryId)).body.recordings,[]);
  const submit={method:'POST',headers:{...jsonHeaders,...headers},body:JSON.stringify({ids,categoryId})};
  assert.equal((await request('/api/admin/recording-categories',{...submit,headers:jsonHeaders})).response.status,401);
  assert.equal((await request('/api/admin/recording-categories',submit)).body.updated,2);
  const mixed=(await request('/api/categories/'+categoryId)).body.recordings;
  for (const id of ids) assert.ok(mixed.some(item=>item.id===id));
  const filed=(await request('/api/recordings/folder/kestenbaum-olam-hakavod')).body.recordings[0];
  assert.equal(filed.categoryId,categoryId);
  const resolved=(await request('/api/recording-details/'+imported.id)).body.recording;
  assert.equal(resolved.id,filed.id);
  assert.equal(resolved.streamUrl,imported.streamUrl);
  assert.equal(resolved.categoryPath.at(-1).name,'Mixed library');
  assert.ok((await request('/api/admin/recordings',{headers})).body.recordings.some(r=>r.id===filed.id));
  const featuredPath='/api/admin/featured';
  assert.equal((await request(featuredPath)).response.status,401);
  const changeFeatured=(featuredMode)=>request('/api/admin/recordings/'+imported.id,{method:'PATCH',headers:{...jsonHeaders,...headers},body:JSON.stringify({featuredMode})});
  assert.equal((await changeFeatured('invalid')).response.status,400);
  assert.equal((await changeFeatured('pin')).response.status,200);
  const adminLineup=(await request(featuredPath,{headers})).body;
  const publicLineup=(await request('/api/home?summary=1')).body.featuredShiurim;
  assert.equal(publicLineup[0].id,imported.id);
  assert.deepEqual(adminLineup.live.map(r=>r.id),publicLineup.map(r=>r.id));
  assert.equal(adminLineup.live[0].featuredMode,'pin');
  assert.equal((await changeFeatured('exclude')).response.status,200);
  const excluded=(await request(featuredPath,{headers})).body;
  assert.ok(!excluded.live.some(r=>r.id===imported.id));
  assert.equal(excluded.library.find(r=>r.id===imported.id).featuredMode,'exclude');
  for (const route of ['analytics?days=90','rabbis','categories','drive/folders','recordings','content','featured','carousel']) {
    assert.equal((await request('/api/admin/'+route)).response.status,401,route);
    assert.equal((await request('/api/admin/'+route,{headers})).response.status,200,route);
  }
  const carouselPost=(url,body)=>request('/api/admin/'+url,{method:'POST',headers:{...headers,...jsonHeaders},body:JSON.stringify(body)});
  const first=(await carouselPost('carousel',{title:'First'})).body.item;
  const second=(await carouselPost('carousel',{title:'Second'})).body.item;
  const move={id:second.id,neighbor:first.id,direction:-1};
  assert.equal((await carouselPost('carousel-order',move)).response.status,200);
  assert.equal((await carouselPost('carousel-order',move)).response.status,409);
  const order=(await request('/api/admin/carousel',{headers})).body.carousel.map(item=>item.id);
  assert.ok(order.indexOf(second.id)<order.indexOf(first.id));
  for (const id of [aacFile.id, wrappedFile.id]) {
    const playable=await fetch(serverUrl(appServer)+'/api/recordings/'+id,{headers:{Range:'bytes=0-4095'}});
    assert.equal(playable.status,206);
    assert.match(playable.headers.get('content-type'),/^audio\/mpeg/);
    assert.equal((await playable.arrayBuffer()).byteLength,4096);
    const seekable=await fetch(serverUrl(appServer)+'/api/recordings/'+id,{headers:{Range:'bytes=4096-8191'}});
    assert.equal(seekable.status,206);
    assert.equal((await seekable.arrayBuffer()).byteLength,4096);
  }
  console.log('Server endpoint and TorahAnytime fallback tests passed');
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    google.auth.GoogleAuth = originalGoogleAuth;
    google.drive = originalDrive;
    if (appServer) await new Promise((resolve) => appServer.close(resolve));
    if (torahAnytimeServer) await new Promise((resolve) => torahAnytimeServer.close(resolve));
    if (temporaryDirectory) await fs.rm(temporaryDirectory, { recursive: true, force: true });
  });
