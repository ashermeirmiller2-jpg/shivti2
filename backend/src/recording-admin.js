'use strict';
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { tmpdir } = require('node:os');
const { join, extname } = require('node:path');
const { randomUUID } = require('node:crypto');

const maxRecordingBytes = 100 * 1024 * 1024;
const maxContributors = 40;
const maxContributorChars = 80;
const driveFolder = 'application/vnd.google-apps.folder';
const fileTypes = {
  mp3: ['audio/mpeg','mp3'], m4a: ['audio/mp4','mov'], wav: ['audio/wav','wav'],
  oga: ['audio/ogg','ogg'], ogg: ['audio/ogg','ogg'], opus: ['audio/ogg','ogg'], flac: ['audio/flac','flac'],
};
const run = promisify(execFile);
function idOk(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{10,200}$/.test(id); }
function fail(status, message) { return Object.assign(new Error(message), { uploadStatus: status }); }
function uploadMetadata(originalName) {
  const name = typeof originalName==='string' ? originalName.normalize('NFC').trim() : '';
  if (!name || name.length > 180 || /[\/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name))
    throw fail(400, 'Use a file name under 180 characters with no slashes or control characters.');
  const kind = extname(name).slice(1).toLowerCase();
  if (!Object.hasOwn(fileTypes, kind)) throw fail(415, 'Choose an MP3, M4A, WAV, OGA, OGG, Opus, or FLAC audio file.');
  const [mimeType, demuxer] = fileTypes[kind];
  return { name, mimeType, demuxer };
}
function normalizedContributors(value) {
  if (!Array.isArray(value) || value.length > maxContributors) return null;
  const result = [];
  const seen = new Set();
  for (const raw of value) {
    if (typeof raw !== 'string' || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(raw)) return null;
    const name = raw.normalize('NFC').trim().replace(/\s+/gu,' ');
    if (!name || [...name].length > maxContributorChars) return null;
    const key = name.toLowerCase();
    if (!seen.has(key)) { seen.add(key); result.push(name); }
  }
  return result;
}
function writerConfig(env) {
  const parts = [env.SHIVTI_UPLOAD_GOOGLE_CLIENT_ID, env.SHIVTI_UPLOAD_GOOGLE_CLIENT_SECRET, env.SHIVTI_UPLOAD_GOOGLE_REFRESH_TOKEN];
  return parts.every(x => typeof x === 'string' && x.trim()) ? parts.map(x => x.trim()) : null;
}
async function verifyTarget(drive, wanted, root, signal) {
  if (!idOk(wanted) || !idOk(root)) throw fail(400, 'Choose a valid Shivti Drive folder.');
  let id = wanted;
  const seen = new Set();
  // Do not use the public discovery cache for a write. Revalidate from Drive.
  for (let depth=0;id && depth<16 && !seen.has(id);depth++) {
    seen.add(id);
    const {data} = await drive.files.get({
      fileId:id, fields:'id,mimeType,parents,trashed,capabilities(canAddChildren)', supportsAllDrives:false,
    }, { signal, timeout:12000 });
    if (data.id!==id || data.trashed || data.mimeType!==driveFolder)
      throw fail(400, 'Choose an existing folder in the Shivti recordings Drive.');
    if (id===wanted && data.capabilities?.canAddChildren!==true)
      throw fail(403, 'The connected Drive account cannot add files to this folder.');
    if (id===root) return;
    id = data.parents?.[0];
    if (!idOk(id)) break;
  }
  throw fail(400, 'Uploads are only allowed inside the Shivti recordings folder.');
}
async function verifyAudio(file, demuxer, env) {
  let out;
  try {
    ({stdout:out} = await run(env.FFPROBE_PATH || 'ffprobe', [
      '-v','error','-protocol_whitelist','file','-f',demuxer,'-show_streams','-show_format','-of','json',file,
    ], { timeout:12000, maxBuffer:64000 }));
  } catch (err) {
    if (err.code==='ENOENT') throw fail(503, 'Audio validation is unavailable on the server.');
    throw fail(415, 'That file could not be opened as the selected audio format.');
  }
  let data;
  try { data = JSON.parse(out); } catch { throw fail(415, 'That file could not be checked as audio.'); }
  const length=Number(data.format?.duration);
  const streams=Array.isArray(data.streams)?data.streams:[];
  if (!Number.isFinite(length) || length<=0 || !streams.some(s=>s.codec_type==='audio')
      || streams.some(s=>s.codec_type==='video' && !s.disposition?.attached_pic))
    throw fail(415, 'Choose a playable audio recording, not a video.');
}

function registerRecordingAdmin(app, { multer, google, requireAdmin, rootFolderId, readContent, mutateContent, onUploaded, env=process.env }) {
  let active = false;
  const tempDir = Symbol('shivti-admin-upload-dir');
  const receive = multer({
    storage:multer.diskStorage({ destination(req,_file,cb){ cb(null,req[tempDir]); }, filename(_req,_file,cb){ cb(null,randomUUID()); } }),
    limits:{ fileSize:maxRecordingBytes, files:1, fields:1, fieldSize:1_024, parts:3 },
  }).single('audio');
  const getContributors = async (_req,res) => {
    try { res.json({ names: normalizedContributors((await readContent()).contributors ?? []) ?? [] }); }
    catch { res.status(503).json({error:'Could not load contributors.'}); }
  };
  app.get('/api/contributors',getContributors);
  app.get('/api/admin/contributors',requireAdmin,getContributors);
  app.put('/api/admin/contributors',requireAdmin,async (req,res)=>{
    const names=normalizedContributors(req.body?.names);
    if (!names) return res.status(400).json({error:'Enter up to 40 names, each 80 characters or fewer.'});
    try {
      await mutateContent(content=>{ content.contributors=names; });
      res.json({names});
    } catch { res.status(503).json({error:'The contributor names couldn’t be saved.'}); }
  });
  app.get('/api/admin/recordings/upload',requireAdmin,(_req,res)=>{
    res.json({ enabled:!!writerConfig(env), maxBytes:maxRecordingBytes });
  });
  app.post('/api/admin/recordings/upload', requireAdmin, async (req,res)=>{
    const config=writerConfig(env);
    if (!config) return res.status(503).json({error:'The Shivti Drive upload connection has not been configured.'});
    const destination=req.query.folderId;
    if (!idOk(destination)) return res.status(400).json({error:'Choose a Shivti Drive folder.'});
    if (!req.is('multipart/form-data')) return res.status(415).json({error:'Select a recording from your device.'});
    if (Number(req.get('content-length'))>maxRecordingBytes+65536) return res.status(413).json({error:'The recording is larger than 100 MB.'});
    if (active) return res.status(429).set('Retry-After','10').json({error:'Another recording is uploading. Please try again shortly.'});
    active=true;
    const controller=new AbortController();
    const abort=()=>controller.abort();
    const closed=()=>{ if (!res.writableFinished) abort(); };
    req.once('aborted',abort);
    res.once('close',closed);
    const deadline=setTimeout(abort,5*60_000);
    try {
      req[tempDir]=await fs.mkdtemp(join(tmpdir(),'shivti-upload-'));
      if (controller.signal.aborted) return;
      await new Promise((resolve,reject)=>{
        const handle=()=>reject(new Error('Upload interrupted.'));
        controller.signal.addEventListener('abort',handle,{once:true});
        if (controller.signal.aborted) return handle();
        receive(req,res,err=>{
          controller.signal.removeEventListener('abort',handle);
          if (err) reject(err);
          else resolve();
        });
      });
      if (!req.file || req.file.size<16) throw fail(400,'Select a nonempty recording.');
      const { name, mimeType, demuxer }=uploadMetadata(req.body?.fileName);
      await verifyAudio(req.file.path,demuxer,env);
      const [clientId,clientSecret,refreshToken]=config;
      const auth=new google.auth.OAuth2(clientId,clientSecret);
      auth.setCredentials({refresh_token:refreshToken});
      const drive=google.drive({version:'v3',auth});
      await verifyTarget(drive,destination,rootFolderId,controller.signal);
      if (controller.signal.aborted) return;
      const body=createReadStream(req.file.path);
      let data;
      try {
        ({data}=await drive.files.create({
          requestBody:{ name, mimeType, parents:[destination] }, media:{ mimeType, body }, fields:'id,name',
          supportsAllDrives:false,
        }, { timeout:150000, signal:controller.signal, retry:false }));
      } finally { body.destroy(); }
      if (!idOk(data?.id)) throw fail(502, 'Google Drive returned no recording ID. Check the folder before trying again.');
      onUploaded(destination);
      if (!res.destroyed) res.status(201).json({ recording:{id:data.id,name:data.name||name} });
    } catch (error) {
      if (res.destroyed) return;
      const status=error.uploadStatus || (error.code==='LIMIT_FILE_SIZE' ? 413 : error instanceof multer.MulterError ? 400 : 502);
      const message=error.uploadStatus ? error.message : status===413 ? 'The recording is larger than 100 MB.'
        :status===400 ? 'Select one audio file to upload.'
        :'Google Drive couldn’t confirm the upload. Check the folder before trying again.';
      res.status(status).json({error:message});
    } finally {
      clearTimeout(deadline);
      req.removeListener('aborted',abort);
      res.removeListener('close',closed);
      if (req[tempDir]) await fs.rm(req[tempDir],{recursive:true,force:true}).catch(()=>{});
      active=false;
    }
  });
}

module.exports={ registerRecordingAdmin, uploadMetadata, normalizedContributors, writerConfig, verifyTarget };
