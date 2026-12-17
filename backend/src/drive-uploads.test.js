const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDriveUploads, validSession } = require('./drive-uploads');
const { ROOT_ID } = require('./upload-folders');

(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shivti-upload-test-'));
  let allocations = 0, sessions = 0, lostResponse = false;
  const transfers = new Map(), files = new Map();
  const missing = () => Object.assign(new Error('missing'), { code: 404 });
  const drive = {
    files: {
      async get({ fileId }) {
        if (fileId === ROOT_ID) return { data: { id: ROOT_ID, name: 'Root', mimeType: 'application/vnd.google-apps.folder', capabilities: { canAddChildren: true } } };
        if (fileId === 'nested-folder-123') return { data: { id: fileId, name: 'Nested', parents: [ROOT_ID], mimeType: 'application/vnd.google-apps.folder', capabilities: { canAddChildren: true } } };
        if (fileId === 'outside-folder-123') return { data: { id: fileId, name: 'Outside', parents: [], mimeType: 'application/vnd.google-apps.folder', capabilities: { canAddChildren: true } } };
        if (!files.has(fileId)) throw missing();
        return { data: files.get(fileId) };
      },
      async list({ q }) { return { data: { files: [...files.values()].filter(f => q.includes(f.appProperties.shivtiUpload)) } }; },
      async generateIds() { return { data: { ids: ['uploaded-file-' + ++allocations] } }; },
    },
    context: { _options: { auth: { async request(request) {
      if (request.method === 'POST') {
        const url = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=' + ++sessions;
        transfers.set(url, { metadata: request.data, bytes: 0, total: Number(request.headers['X-Upload-Content-Length']) });
        return { status: 200, headers: { location: url } };
      }
      const transfer = transfers.get(request.url);
      if (!transfer) return { status: 404 };
      if (request.data.length) {
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(request.headers['Content-Range']);
        assert.equal(Number(match[1]), transfer.bytes);
        transfer.bytes += request.data.length;
        if (lostResponse) { lostResponse = false; throw new TypeError('connection ended after Drive accepted data'); }
      }
      if (transfer.bytes === transfer.total) {
        const file = { ...transfer.metadata, size: String(transfer.total) };
        files.set(file.id, file);
        return { status: 200, data: file };
      }
      return { status: 308, headers: transfer.bytes ? { range: 'bytes=0-' + (transfer.bytes - 1) } : {} };
    } } } },
  };
  const options = { directory, getDrive: async () => drive };
  let uploads = createDriveUploads(options);
  const metadata = { key: 'stable-key-for-recording-1234567', name: 'Torah.mp3', parentId: 'nested-folder-123', size: 512 * 1024 + 5, mimeType: 'audio/mpeg' };
  let state = await uploads.start(metadata);
  assert.equal(state.nextOffset, 0);
  lostResponse = true;
  await assert.rejects(uploads.chunk(state.id, 0, Buffer.alloc(256 * 1024)), /connection ended/);
  uploads = createDriveUploads(options); // Resume after process recreation.
  state = await uploads.status(state.id);
  assert.equal(state.nextOffset, 256 * 1024);
  state = await uploads.chunk(state.id, state.nextOffset, Buffer.alloc(256 * 1024));
  assert.equal(state.nextOffset, 512 * 1024);
  state = await uploads.chunk(state.id, state.nextOffset, Buffer.alloc(5));
  assert.equal(state.complete, true);
  assert.equal(files.size, 1);
  assert.equal((await uploads.start(metadata)).complete, true);
  assert.equal(allocations, 1);
  await fs.rm(directory, { recursive: true }); // Recover a completed request after local cache loss.
  assert.equal((await createDriveUploads(options).start(metadata)).complete, true);
  assert.equal(allocations, 1);
  await assert.rejects(uploads.start({ ...metadata, parentId: 'outside-folder-123' }), /outside the upload root/);
  await assert.rejects(uploads.start({ ...metadata, name: 'Different.mp3' }), /different recording/);
  await assert.rejects(uploads.start({ ...metadata, size: 2 ** 40 }), /1 GiB/);
  await assert.rejects(uploads.chunk('../../escape', 0, Buffer.alloc(1)), /Invalid upload ID/);
  assert.equal(validSession('https://evil.example/upload/drive/v3/files'), false);
  assert.equal(validSession('http://www.googleapis.com/upload/drive/v3/files'), false);
  await fs.rm(directory, { recursive: true, force: true });
  console.log('PASS: resumable Drive chunks, uncertain response recovery, restart recovery, deduplication and root confinement');
})().catch(error => { console.error(error); process.exitCode = 1; });
