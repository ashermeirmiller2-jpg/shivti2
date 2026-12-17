const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { google } = require('googleapis');

(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shivti-security-'));
  Object.assign(process.env, { NODE_ENV: 'production', DARCHEI_TORAH_DATA_DIR: directory,
    RECORDINGS_FOLDER_ID: 'root-folder-123', ADMIN_USERNAME: 'security-admin', ADMIN_PASSWORD: 'test-password',
    ADMIN_SESSION_SECRET: 'test-only-security-secret-at-least-32-bytes',
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'test@example.com', private_key: 'test', project_id: 'test' }) });
  let mediaReads = 0;
  google.auth.GoogleAuth = class { async getAccessToken() { return 'test'; } };
  google.drive = () => ({ files: { get: async (request) => {
    if (request.alt === 'media') { mediaReads++; return { status: 200, headers: {}, data: Readable.from(Buffer.from('audio')) }; }
    if (request.fileId === 'nested-folder-123') return { data: { id: request.fileId, name: 'Nested', mimeType: 'application/vnd.google-apps.folder', parents: ['root-folder-123'] } };
    return { data: { id: request.fileId, name: 'Shiur.mp3', mimeType: 'audio/mpeg', size: '5',
      parents: request.fileId === 'outside-library-file' ? [] : request.fileId === 'nested-recording-123' ? ['nested-folder-123'] : ['root-folder-123'] } };
  } } });
  const { app } = require('./server');
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (url, options = {}) => fetch(base + url, options);
  const json = { 'Content-Type': 'application/json' };
  try {
    for (const suffix of ['', '/download']) {
      const denied = await send('/api/recordings/outside-library-file' + suffix);
      assert.equal(denied.status, 404);
      await denied.text();
    }
    assert.equal(mediaReads, 0, 'Out-of-library audio must never be fetched');
    for (const id of ['published-recording-1', 'nested-recording-123']) {
      const audio = await send('/api/recordings/' + id);
      assert.equal(audio.status, 200);
      assert.equal(await audio.text(), 'audio');
    }
    const login = await send('/api/admin/login', { method: 'POST', headers: { ...json, Origin: 'https://shivtitorah.com', 'Sec-Fetch-Site': 'cross-site' }, body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD }) });
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Lax; Secure/);
    assert.equal(login.headers.get('cache-control'), 'no-store');
    const { sessionToken } = await login.json();
    const bearer = { Authorization: 'Bearer ' + sessionToken };
    const trusted = await send('/api/admin/content', { headers: { ...bearer, Origin: 'https://shivtitorah.com', 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(trusted.status, 200); await trusted.text();
    const hostile = await send('/api/admin/content', { headers: { ...bearer, Origin: 'https://evil.example' } });
    assert.equal(hostile.status, 403);
    assert.equal(hostile.headers.get('access-control-allow-credentials'), null); await hostile.text();
    const malformed = await send('/api/admin/content', { headers: { Authorization: bearer.Authorization + '.extra' } });
    assert.equal(malformed.status, 401); await malformed.text();
    const originalUsername = process.env.ADMIN_USERNAME;
    process.env.ADMIN_USERNAME = 'replacement-admin';
    const obsolete = await send('/api/admin/content', { headers: bearer });
    assert.equal(obsolete.status, 401); await obsolete.text();
    process.env.ADMIN_USERNAME = originalUsername;
    for (let i = 0; i < 50; i++) {
      const bad = await send('/api/admin/login', { method: 'POST', headers: json, body: JSON.stringify({ username: 'wrong', password: 'wrong' }) });
      assert.equal(bad.status, 401); await bad.text();
    }
    const limited = await send('/api/admin/login', { method: 'POST', headers: json, body: '{}' });
    assert.equal(limited.status, 429); await limited.text();
    console.log('security API tests passed');
  } finally { await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
