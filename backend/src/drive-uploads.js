const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const folders = require('./upload-folders');

const CHUNK = 4 * 1024 * 1024;
function fail(status, message, retryable = false) { return Object.assign(new Error(message), { status, uploadError: true, retryable }); }
function header(response, key) { return response.headers?.get?.(key) ?? response.headers?.[key.toLowerCase()]; }
function validSession(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'www.googleapis.com'
      && !parsed.username && !parsed.password && parsed.pathname.startsWith('/upload/drive/v3/files');
  } catch { return false; }
}
function validate(input) {
  if (!input || typeof input.key !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(input.key))
    throw fail(400, 'A valid upload key is required');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 200
      || /[\u0000-\u001f\u007f]/.test(input.name)) throw fail(400, 'Enter an upload name of at most 200 characters');
  if (!Number.isSafeInteger(input.size) || input.size < 1 || input.size > 1024 ** 3)
    throw fail(400, 'Recordings must be between 1 byte and 1 GiB');
  if (typeof input.mimeType !== 'string' || !/^audio\/[a-z0-9.+-]{1,60}$/i.test(input.mimeType))
    throw fail(400, 'Choose an audio recording');
  return { key: input.key, name: input.name.trim(), size: input.size, mimeType: input.mimeType, parentId: input.parentId };
}

function createDriveUploads({ directory, getDrive, invalidate = () => {} }) {
  const busy = new Set();
  const filePath = (id) => path.join(directory, `${id}.json`);
  async function locked(id, operation) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw fail(400, 'Invalid upload ID');
    if (busy.has(id)) throw fail(409, 'This upload is busy. Retry its status shortly.', true);
    busy.add(id);
    try { return await operation(); } finally { busy.delete(id); }
  }
  async function save(state) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = `${filePath(state.id)}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
    await fs.rename(temporary, filePath(state.id));
  }
  async function load(id) {
    try { return JSON.parse(await fs.readFile(filePath(id), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') throw fail(404, 'Upload not found. Select the recording again.'); throw error; }
  }
  async function destination(drive, parentId) {
    const selected = await folders.destination(drive, parentId);
    if (!selected.writable) throw fail(403, 'The connected Drive account cannot upload into this folder');
  }
  function result(state) {
    return { id: state.id, nextOffset: state.nextOffset || 0, size: state.size,
      complete: Boolean(state.complete), file: state.complete ? { id: state.fileId, name: state.name } : null };
  }
  async function request(drive, url, options) {
    if (!validSession(url)) throw fail(502, 'Drive returned an invalid upload location');
    const auth = drive.context?._options?.auth;
    if (!auth?.request) throw fail(503, 'Drive upload authorization is unavailable');
    return auth.request({ url, ...options, timeout: 60000, maxRedirects: 0,
      validateStatus: (status) => [200, 201, 308, 404, 410].includes(status) });
  }
  async function completed(drive, state, data) {
    if (data?.id !== state.fileId) throw fail(502, 'Drive returned an unexpected uploaded file');
    const { data: file } = await drive.files.get({ fileId: state.fileId,
      fields: 'id,name,size,parents,trashed', supportsAllDrives: true });
    if (file.trashed || !file.parents?.includes(state.parentId) || Number(file.size) !== state.size)
      throw fail(502, 'The uploaded recording could not be verified in its selected folder');
    state.complete = true;
    state.nextOffset = state.size;
    delete state.session;
    await save(state);
    await invalidate(state.parentId);
    return result(state);
  }
  async function initialize(drive, state) {
    // A pre-generated file ID makes reinitializing a lost session idempotent.
    if (!state.fileId) {
      const { data } = await drive.files.generateIds({ count: 1, space: 'drive' });
      if (!data.ids?.[0]) throw fail(502, 'Drive could not allocate an upload');
      state.fileId = data.ids[0];
      await save(state);
    } else {
      try {
        const { data } = await drive.files.get({ fileId: state.fileId, fields: 'id,size', supportsAllDrives: true });
        if (Number(data.size) === state.size) return completed(drive, state, data);
      } catch (error) { if (Number(error.code ?? error.response?.status) !== 404) throw error; }
    }
    const response = await request(drive,
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size', {
        method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': state.mimeType, 'X-Upload-Content-Length': String(state.size) },
        data: { id: state.fileId, name: state.name, mimeType: state.mimeType, parents: [state.parentId], appProperties: { shivtiUpload: state.id } },
      });
    const location = header(response, 'location');
    if (![200, 201].includes(response.status) || !validSession(location))
      throw fail(502, 'Drive could not start a resumable upload');
    state.session = location;
    state.nextOffset = 0;
    await save(state);
    return result(state);
  }
  async function probe(drive, state) {
    if (state.complete) return result(state);
    if (!state.session) return initialize(drive, state);
    const response = await request(drive, state.session, { method: 'PUT', data: Buffer.alloc(0),
      headers: { 'Content-Length': '0', 'Content-Range': `bytes */${state.size}` } });
    if ([200, 201].includes(response.status)) return completed(drive, state, response.data);
    if ([404, 410].includes(response.status)) { delete state.session; return initialize(drive, state); }
    const range = header(response, 'range');
    const match = range && /^bytes=0-(\d+)$/.exec(range);
    if (range && !match) throw fail(502, 'Drive returned an invalid upload progress range');
    state.nextOffset = match ? Number(match[1]) + 1 : 0;
    if (!Number.isSafeInteger(state.nextOffset) || state.nextOffset > state.size)
      throw fail(502, 'Drive returned an invalid upload position');
    await save(state);
    return result(state);
  }
  return {
    async start(input) {
      const metadata = validate(input);
      const id = crypto.createHash('sha256').update(metadata.key).digest('hex');
      return locked(id, async () => {
        const drive = await getDrive();
        await destination(drive, metadata.parentId);
        let state;
        try { state = await load(id); }
        catch (error) { if (error.status !== 404) throw error; }
        if (state) {
          for (const field of ['name', 'parentId', 'size', 'mimeType'])
            if (state[field] !== metadata[field]) throw fail(409, 'This upload key belongs to a different recording');
        } else {
          state = { ...metadata, id, createdAt: Date.now() };
          const found = await drive.files.list({
            q: `'${metadata.parentId}' in parents and appProperties has { key='shivtiUpload' and value='${id}' } and trashed=false`,
            fields: 'files(id,name,size)', pageSize: 10, supportsAllDrives: true, includeItemsFromAllDrives: true,
          });
          const existing = found.data.files?.find(file => file.name === metadata.name && Number(file.size) === metadata.size);
          if (existing) { state.fileId = existing.id; await save(state); return completed(drive, state, existing); }
          await save(state);
        }
        return probe(drive, state);
      });
    },
    async status(id) {
      return locked(id, async () => {
        const state = await load(id), drive = await getDrive();
        await destination(drive, state.parentId);
        return probe(drive, state);
      });
    },
    async chunk(id, offset, bytes) {
      if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > CHUNK
          || !Number.isSafeInteger(offset) || offset < 0) throw fail(400, 'Invalid recording chunk');
      return locked(id, async () => {
        const state = await load(id), drive = await getDrive();
        await destination(drive, state.parentId);
        const current = await probe(drive, state);
        if (current.complete || current.nextOffset !== offset) return current;
        if (offset + bytes.length > state.size || offset % (256 * 1024) !== 0
            || offset + bytes.length < state.size && bytes.length % (256 * 1024) !== 0)
          throw fail(400, 'Recording chunk is outside its declared size or alignment');
        const response = await request(drive, state.session, { method: 'PUT', data: bytes,
          headers: { 'Content-Type': state.mimeType, 'Content-Length': String(bytes.length),
            'Content-Range': `bytes ${offset}-${offset + bytes.length - 1}/${state.size}` } });
        if ([200, 201].includes(response.status)) return completed(drive, state, response.data);
        if ([404, 410].includes(response.status)) { delete state.session; return initialize(drive, state); }
        return probe(drive, state);
      });
    },
  };
}
module.exports = { createDriveUploads, CHUNK, validSession };
