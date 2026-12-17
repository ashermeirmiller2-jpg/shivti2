const ROOT_ID = '1G-RZM80l31sM3vgjLsEzxiRF1AHm6na3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const validId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{10,200}$/.test(id);

function error(status, message) {
  return Object.assign(new Error(message), { status, uploadFolderError: true });
}

async function destination(drive, id) {
  if (!validId(id)) throw error(400, 'Invalid folder ID');
  const visited = new Set();
  const path = [];
  let current = id;
  let writable = false;
  while (current) {
    if (visited.has(current)) throw error(404, 'Folder is outside the upload root');
    visited.add(current);
    const { data } = await drive.files.get({
      fileId: current, fields: 'id,name,mimeType,parents,trashed,capabilities(canAddChildren)', supportsAllDrives: true,
    });
    if (data.id !== current || data.mimeType !== FOLDER_MIME || data.trashed) {
      throw error(404, 'Folder is outside the upload root');
    }
    path.unshift({ id: data.id, name: data.name });
    if (current === id) writable = data.capabilities?.canAddChildren === true;
    if (current === ROOT_ID) return { folder: path[path.length - 1], path, writable };
    if (!Array.isArray(data.parents) || data.parents.length !== 1 || !validId(data.parents[0])) {
      throw error(404, 'Folder is outside the upload root');
    }
    current = data.parents[0];
  }
  throw error(404, 'Folder is outside the upload root');
}

async function browse(drive, id) {
  const selected = await destination(drive, id);
  const folders = [];
  let pageToken;
  do {
    const { data } = await drive.files.list({
      q: `'${id}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
      fields: 'nextPageToken,files(id,name)', pageSize: 1000, pageToken, spaces: 'drive',
      supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    folders.push(...(data.files || []).filter((folder) => validId(folder.id) && typeof folder.name === 'string'));
    pageToken = data.nextPageToken || undefined;
  } while (pageToken);
  return { ...selected, folders };
}

async function create(drive, id, name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 200 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw error(400, 'Enter a folder name of at most 200 characters');
  }
  const selected = await destination(drive, id);
  if (!selected.writable) throw error(403, 'The Drive account cannot create folders here');
  const { data } = await drive.files.create({
    requestBody: { name: name.trim(), mimeType: FOLDER_MIME, parents: [id] },
    fields: 'id,name', supportsAllDrives: true,
  });
  return data;
}

module.exports = { ROOT_ID, browse, create, destination };

