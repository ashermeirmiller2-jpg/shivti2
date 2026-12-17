const { searchCatalog } = require('./search-engine');
const { titleKeys } = require('./hotline-library');

function oneEdit(left, right) {
  if (Math.abs(left.length - right.length) > 1) return false;
  let a = 0, b = 0, changes = 0;
  while (a < left.length && b < right.length) {
    if (left[a] === right[b]) { a++; b++; continue; }
    if (++changes > 1) return false;
    if (left[a] === right[b + 1] && left[a + 1] === right[b]) { a += 2; b += 2; }
    else { if (left.length >= right.length) a++; if (right.length >= left.length) b++; }
  }
  return changes + Number(a < left.length || b < right.length) <= 1;
}
function smartSearch(recordings, query, keypad = false) {
  if (!keypad) {
    const cleaned = String(query || '').slice(0, 160).replace(/\b(?:find|please|play|search|for|by|shiurim|shiur|rabbi|about|on|the)\b/gi, ' ').trim();
    return { recordings: cleaned ? searchCatalog(recordings, [], { q: cleaned }).results : [], approximate: false };
  }
  const parts = String(query || '').split(/[01]+/).filter(Boolean);
  if (!parts.length) return { recordings: [], approximate: false };
  const ranked = recordings.map((recording) => {
    const fields = [recording.title, recording.name, recording.rabbiName, recording.category,
      ...(recording.categoryPath || []).map((item) => item.name), recording.holiday, ...(recording.tags || [])];
    const words = fields.flat().filter((value) => typeof value === 'string').flatMap(titleKeys);
    const score = parts.reduce((sum, part) => {
      const exact = words.some((word) => word.startsWith(part));
      const close = !exact && part.length >= 4 && words.some((word) => oneEdit(part, word.slice(0, part.length)));
      return sum === null || (!exact && !close) ? null : sum + (exact ? 10 : 1);
    }, 0);
    return { recording, score };
  }).filter((item) => item.score !== null).sort((a, b) => b.score - a.score);
  const exact = ranked.filter((item) => item.score === parts.length * 10);
  return { recordings: (exact.length ? exact : ranked).map((item) => item.recording), approximate: !exact.length && ranked.length > 0 };
}
function seriesRecordings(recordings, list) {
  return recordings.filter((recording) => (recording.rabbiId || recording.rabbiName) === list.id
    && (!list.folderId || recording.folderPath?.some((folder) => folder.id === list.folderId)))
    .sort((a, b) => String(a.recordingDate || a.createdTime || '').localeCompare(String(b.recordingDate || b.createdTime || ''))
      || String(a.title || a.name).localeCompare(String(b.title || b.name), 'en', { numeric: true }));
}
function seriesFor(recording) {
  const folder = recording.folderPath?.at(-1);
  return { kind: 'series', id: recording.rabbiId || recording.rabbiName,
    ...(folder && folder.id !== recording.rabbiId ? { folderId: folder.id } : {}),
    label: String(folder?.name && folder.name !== recording.rabbiName ? `${recording.rabbiName || 'Shiur series'}: ${folder.name}` : recording.rabbiName || folder?.name || 'Shiur series').slice(0, 100) };
}
function buildSession(recordings, minutes, scope = {}, rate = 1) {
  const budget = Math.floor(Math.max(1, Math.min(180, minutes)) * 2);
  const candidates = recordings.filter((recording) => Number(recording.durationSeconds) > 0
    && (scope.kind !== 'rabbi' || (recording.rabbiId || recording.rabbiName) === scope.id)
    && (scope.kind !== 'category' || recording.categoryId === scope.id || recording.categoryPath?.some((item) => item.id === scope.id)));
  const slots = Array(budget + 1).fill(null);
  slots[0] = { ids: [], seconds: 0 };
  for (const recording of candidates) {
    const seconds = Number(recording.durationSeconds) / rate;
    const cost = Math.ceil(seconds / 30);
    if (cost < 1 || cost > budget) continue;
    for (let total = budget; total >= cost; total--) {
      const previous = slots[total - cost];
      if (!previous || previous.ids.length >= 12 || (slots[total] && slots[total].seconds >= previous.seconds + seconds)) continue;
      slots[total] = { ids: [...previous.ids, recording.id], seconds: previous.seconds + seconds };
    }
  }
  const best = slots.filter(Boolean).sort((a, b) => b.seconds - a.seconds)[0];
  const byId = new Map(recordings.map((recording) => [recording.id, recording]));
  return best.ids.map((id) => byId.get(id));
}
module.exports = { smartSearch, seriesRecordings, seriesFor, buildSession };
