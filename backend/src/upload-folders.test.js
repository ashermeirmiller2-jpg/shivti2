const assert = require('node:assert/strict');
const { ROOT_ID, browse, create } = require('./upload-folders');

const mimeType = 'application/vnd.google-apps.folder';
const folders = new Map([
  [ROOT_ID, { id: ROOT_ID, name: 'Root', mimeType, capabilities: { canAddChildren: true } }],
  ['folder-000001', { id: 'folder-000001', name: 'First', mimeType, parents: [ROOT_ID], capabilities: { canAddChildren: true } }],
  ['folder-000002', { id: 'folder-000002', name: 'Second', mimeType, parents: ['folder-000001'], capabilities: { canAddChildren: true } }],
  ['outside-00001', { id: 'outside-00001', name: 'Outside', mimeType, parents: ['another-00001'], capabilities: { canAddChildren: true } }],
  ['another-00001', { id: 'another-00001', name: 'Other', mimeType, capabilities: { canAddChildren: true } }],
]);
const creations = [];
const drive = { files: {
  get: async ({ fileId }) => ({ data: folders.get(fileId) || {} }),
  list: async ({ pageToken }) => pageToken
    ? { data: { files: [{ id: 'folder-000002', name: 'Second' }] } }
    : { data: { files: [{ id: 'folder-000001', name: 'First' }], nextPageToken: 'next' } },
  create: async ({ requestBody }) => { creations.push(requestBody); return { data: { id: 'created-00001', name: requestBody.name } }; },
} };

(async () => {
  const result = await browse(drive, 'folder-000002');
  assert.deepEqual(result.path.map((folder) => folder.id), [ROOT_ID, 'folder-000001', 'folder-000002']);
  assert.equal(result.folders.length, 2, 'all Drive pages are included');
  assert.equal((await create(drive, 'folder-000002', ' New folder ')).name, 'New folder');
  assert.deepEqual(creations[0].parents, ['folder-000002']);
  await assert.rejects(create(drive, 'outside-00001', 'Not allowed'), { status: 404 });
  await assert.rejects(create(drive, 'folder-000002', ''), { status: 400 });
  folders.get('folder-000002').capabilities.canAddChildren = false;
  await assert.rejects(create(drive, 'folder-000002', 'Denied'), { status: 403 });
  folders.get('folder-000002').capabilities.canAddChildren = true;
  folders.get('folder-000001').parents = ['folder-000002'];
  await assert.rejects(create(drive, 'folder-000002', 'Cycle'), { status: 404 });
  assert.equal(creations.length, 1, 'rejected destinations never create folders');
  console.log('Upload folder tests passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });

