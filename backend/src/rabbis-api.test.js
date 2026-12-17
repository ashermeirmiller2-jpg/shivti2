const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { breitowitzProfile } = require('./breitowitz');
const { kestenbaumProfile } = require('./kestenbaum');
const { applyRabbiArtwork, rabbiArtworkUrl } = require('./rabbi-artwork');
const { folderLibrary } = require('./rabbi-library');

async function run() {
  const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const handlers = new Map();
  const content = { rabbis: [{ id: 'rabbi-cohen', name: 'Rabbi Cohen', biography: 'Teacher' }, { id: 'hidden', name: 'Hidden', enabled: false }] };
  let rootUnavailable = false;
  let externalCalls = 0;
  let discoveryCalls = 0;
  const folders = [{ id: 'rabbi-cohen', name: 'Rabbi Cohen' }, { id: 'feifer-root', name: 'Rabbi M Pfeifer' }];
  const context = {
    hotlineDirectory: { rabbiCode: () => '' },
    breitowitzProfile, kestenbaumProfile, applyRabbiArtwork, rabbiArtworkUrl, folderLibrary, discoveryCache: null,
    app: { get: (route, handler) => handlers.set(route, handler) }, console: { error() {} },
    folderId: 'root', readContent: async () => content,
    listDriveContents: async () => { if (rootUnavailable) throw new Error('Drive offline'); return { folders, recordings: [] }; },
    readMapping: async () => ({}),
    getTorahAnytimeRecordings: async () => { externalCalls++; return [{ id: 'external' }]; },
    getRecordingDiscovery: async () => { discoveryCalls++; return { rootContents: { folders }, entries: [] }; },
    buildHome: () => ({ recordings: [{ id: 'recording', rabbiId: 'rabbi-cohen' }] }),
    newestRecordingFirst: () => 0, safeErrorCode: () => 'offline',
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('function canonicalRabbiName'), source.indexOf('async function getTorahAnytimeRecordings')), context);
  vm.runInContext(source.slice(source.indexOf('function publicRabbi'), source.indexOf('function publicCategory')), context);
  vm.runInContext(source.slice(source.indexOf("app.get('/api/rabbis',"), source.indexOf("app.get('/api/time-frame',")), context);
  const request = async (route, params = {}, query = {}) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await handlers.get(route)({ params, query }, res);
    return res;
  };
  const directory = await request('/api/rabbis');
  assert.equal(directory.code, 200);
  assert.deepEqual(Array.from(directory.body.rabbis, (rabbi) => rabbi.id), ['rabbi-cohen', 'feifer-root', kestenbaumProfile.id, breitowitzProfile.id]);
  assert.equal(externalCalls, 0, 'The directory must not wait for the external lecture feed');
  assert.equal(discoveryCalls, 0, 'The directory must not crawl recordings');
  const profile = await request('/api/rabbis/:id', { id: 'rabbi-cohen' }, { summary: '1' });
  assert.equal(profile.code, 200);
  assert.equal(profile.body.rabbi.biography, 'Teacher');
  assert.equal(discoveryCalls, 0, 'Profile metadata must not crawl recordings');
  assert.equal(externalCalls, 0);
  assert.equal((await request('/api/rabbis/:id', { id: 'hidden' }, { summary: '1' })).code, 404);
  assert.equal((await request('/api/rabbis/:id', { id: 'missing' }, { summary: '1' })).code, 404);
  const legacyProfile = await request('/api/rabbis/:id', { id: 'rabbi-cohen' });
  assert.equal(legacyProfile.body.recordings[0].id, 'recording', 'Existing full-profile clients retain their recordings');
  assert.equal(discoveryCalls, 1);
  const overview = await request('/api/rabbis/:id', { id: 'rabbi-cohen' }, { overview: '1' });
  assert.equal(overview.body.recordingCount, 1);
  assert.equal(overview.body.latestRecordings[0].id, 'recording');
  assert.equal(overview.body.recordingIds[0], 'recording');
  const importedProfile = await request('/api/rabbis/:id', { id: breitowitzProfile.id }, { summary: '1' });
  assert.equal(importedProfile.body.rabbi.name, breitowitzProfile.name);
  rootUnavailable = true;
  assert.equal((await request('/api/rabbis')).code, 503);
  rootUnavailable = false;
  assert.equal((await request('/api/rabbis')).code, 200, 'A transient failure must be retryable');

  vm.runInContext(source.slice(source.indexOf("function importedMetadata"),source.indexOf("function topicMembership")),context);
  context.findCategoryForFolderPath = () => null;
  context.process = { env: { TORAHANYTIME_RABBI_FOLDER_ID: 'feifer-root' } };
  context.torahAnytimeSpeakerId = '1210';
  context.validId = () => true;
  context.assertFolderUnderRoot = async (id) => ({ id, name: id, parentId: 'root' });
  context.publicFolder = (folder) => folder;
  context.mapTorahAnytimeYearFolders = (recordings) => recordings;
  context.hebrewYearFromFolderName = () => null;
  vm.runInContext(source.slice(source.indexOf("app.get('/api/recordings/folder/"), source.indexOf("app.get('/api/home',")), context);
  externalCalls = 0;
  assert.equal((await request('/api/recordings/folder/:folderId', { folderId: 'rabbi-cohen' })).code, 200);
  assert.equal(externalCalls, 0, 'Unrelated Rabbi folders must not wait for the external feed');
  assert.equal((await request('/api/recordings/folder/:folderId', { folderId: 'feifer-root' })).code, 200);
  assert.equal(externalCalls, 1, 'Pfeifer year-folder integration remains available');
  context.assertFolderUnderRoot = async (id) => ({ id, name: '5786', parentId: 'feifer-root' });
  await request('/api/recordings/folder/:folderId', { folderId: 'year-5786' });
  assert.equal(externalCalls, 2, 'Existing Pfeifer year folders still include imported recordings');

  context.getTorahAnytimeRecordings = async () => [{ id: 'qa-recording', rabbiId: breitowitzProfile.id, folderPath: [{ id: breitowitzProfile.id, name: breitowitzProfile.name }, { id: 'breitowitz-qa', name: 'Q&A' }] }];
  const importedRoot = await request('/api/recordings/folder/:folderId', { folderId: breitowitzProfile.id });
  assert.equal(importedRoot.code, 200);
  assert.equal(importedRoot.body.folders[0].recordingCount, 1);
  const importedFolder = await request('/api/recordings/folder/:folderId', { folderId: 'breitowitz-qa' });
  assert.equal(importedFolder.body.recordings[0].id, 'qa-recording');
  assert.equal((await request('/api/recordings/folder/:folderId', { folderId: 'breitowitz-unknown' })).code, 404);
  content.rabbis.push({ ...breitowitzProfile, enabled: false });
  assert.equal((await request('/api/recordings/folder/:folderId', { folderId: breitowitzProfile.id })).code, 404);

  const seriesPath = [{ id: kestenbaumProfile.id, name: kestenbaumProfile.name }, { id: 'kestenbaum-olam-hakavod', name: 'Olam Ha’Kavod' }];
  content.rabbis.push({ ...kestenbaumProfile, photoUrl: '/admin-cover.png' });
  context.getTorahAnytimeRecordings = async () => [2, 1].map(n => ({ id: `series-${n}`, rabbiId: kestenbaumProfile.id, seriesNumber: n, folderPath: seriesPath }));
  const series = await request('/api/recordings/folder/:folderId', { folderId: 'kestenbaum-olam-hakavod' });
  assert.equal(series.code, 200);
  assert.deepEqual(series.body.recordings.map(r => r.id), ['series-1', 'series-2']);
  assert.ok(series.body.recordings.every(r => r.coverUrl === '/admin-cover.png'));
  assert.equal((await request('/api/recordings/folder/:folderId', { folderId: kestenbaumProfile.id })).body.folders[0].recordingCount, 2);
  let driveChecks = 0;
  const folderContext = {
    folderId: 'root', discoveryCacheTtlMs: 300_000,
    discoveryCache: { createdAt: Date.now(), rootContents: { folders }, entries: [{ folderPath: [folders[0], { id: 'nested', name: '5786' }] }] },
    driveFolderMimeType: 'folder',
    getDrive: async () => { driveChecks++; return { files: { get: async () => ({ data: { id: 'outside', name: 'Outside', mimeType: 'folder', parents: [] } }) } }; },
  };
  vm.createContext(folderContext);
  vm.runInContext(source.slice(source.indexOf('async function assertFolderUnderRoot'), source.indexOf('function canonicalRabbiName')), folderContext);
  assert.equal((await folderContext.assertFolderUnderRoot('rabbi-cohen')).parentId, 'root');
  assert.equal((await folderContext.assertFolderUnderRoot('nested')).parentId, 'rabbi-cohen');
  assert.equal(driveChecks, 0, 'Already-verified discovery paths should not repeat Drive ancestry calls');
  await assert.rejects(folderContext.assertFolderUnderRoot('outside'), (error) => error.code === 404);
  assert.equal(driveChecks, 1, 'Unverified folders must still be checked against the recordings root');
  folderContext.discoveryCache.createdAt = 0;
  await assert.rejects(folderContext.assertFolderUnderRoot('rabbi-cohen'), (error) => error.code === 404);
  assert.equal(driveChecks, 2, 'Expired discovery must not bypass folder verification');
  console.log('Rabbi directory, fast profiles, legacy API, folder loading and retry recovery passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
