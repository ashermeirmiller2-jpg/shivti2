type RabbiRecording = {
  id: string;
  rabbiId?: string | null;
  rabbiName?: string | null;
  folderPath?: Array<{ name: string }>;
  modifiedTime?: string | null;
  updatedAt?: string | null;
  recordedAt?: string | null;
  createdTime?: string | null;
};

export function newestStackRecordingFirst(a: RabbiRecording, b: RabbiRecording) {
  const year = (recording: RabbiRecording) => Math.max(0, ...(recording.folderPath || []).map(folder =>
    Number(folder.name.match(/(?:^|\D)(5\d{3})(?=\D|$)/)?.[1]) || 0));
  const editTime = (recording: RabbiRecording) => Math.max(
    Date.parse(recording.modifiedTime || '') || 0,
    Date.parse(recording.updatedAt || '') || 0);
  const date = (recording: RabbiRecording) => Date.parse(recording.recordedAt || recording.createdTime || '') || 0;
  return year(b) - year(a) || editTime(b) - editTime(a) || date(b) - date(a) || a.id.localeCompare(b.id);
}

// Keep each Rabbi's stack ordered by folder year, then newest edit.
export function groupParshaRecordings<T extends RabbiRecording>(recordings: T[]) {
  const normalizeName = (name?: string | null) => (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const idsByName = new Map<string, Set<string>>();
  for (const recording of recordings) {
    const name = normalizeName(recording.rabbiName);
    if (!name || !recording.rabbiId) continue;
    const ids = idsByName.get(name) || new Set<string>();
    ids.add(recording.rabbiId);
    idsByName.set(name, ids);
  }
  const groups = new Map<string, { key: string; recordings: T[] }>();
  for (const recording of recordings) {
    const name = normalizeName(recording.rabbiName);
    const matchingIds = idsByName.get(name);
    const rabbiId = recording.rabbiId || (matchingIds?.size === 1 ? [...matchingIds][0] : null);
    // Unknown speakers stay separate rather than becoming a misleading Rabbi stack.
    const key = rabbiId ? `rabbi:${rabbiId}` : name ? `name:${name}` : `recording:${recording.id}`;
    const group = groups.get(key) || { key, recordings: [] };
    group.recordings.push(recording);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => ({ ...group, recordings: [...group.recordings].sort(newestStackRecordingFirst) }));
}
