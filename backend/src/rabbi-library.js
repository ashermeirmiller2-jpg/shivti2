function folderLibrary(recordings, root, requestedId = root.id, suppliedFolders = []) {
  const byId = new Map([[root.id, { ...root, parentId: null }]]);
  const counts = new Map();
  for (const recording of recordings) {
    let parentId = null;
    for (const folder of recording.folderPath || []) {
      if (!byId.has(folder.id)) byId.set(folder.id, { ...folder, parentId });
      counts.set(folder.id, (counts.get(folder.id) || 0) + 1);
      parentId = folder.id;
    }
  }
  for (const folder of suppliedFolders) {
    if (!byId.has(folder.id)) byId.set(folder.id, { ...folder, parentId: requestedId });
  }
  const current = byId.get(requestedId);
  if (!current) return null;
  const folders = [...byId.values()].filter((folder) => folder.parentId === requestedId)
    .map((folder) => ({ ...folder, recordingCount: counts.get(folder.id) || 0 }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const ancestors = [];
  const visited = new Set();
  let ancestor = current;
  while (ancestor && !visited.has(ancestor.id)) {
    visited.add(ancestor.id);
    ancestors.unshift({ id: ancestor.id, name: ancestor.name });
    ancestor = byId.get(ancestor.parentId);
  }
  return {
    folder: { ...current, recordingCount: counts.get(requestedId) ?? (requestedId === root.id ? recordings.length : 0) },
    folders, ancestors,
    recordings: recordings.filter((recording) => recording.folderPath?.at(-1)?.id === requestedId
      || (!recording.folderPath?.length && requestedId === root.id)),
  };
}

module.exports = { folderLibrary };
