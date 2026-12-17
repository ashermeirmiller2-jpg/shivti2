import type { ListenerRecording } from '@/components/listener-provider';
import { apiUrl } from '@/lib/api';
import { fetchPublicJson } from '@/lib/public-api-cache';
import { getInstantHome } from '@/lib/instant-catalog';
import { normalizeRecordingTitle } from '@/lib/recording-title';
export { apiUrl } from '@/lib/api';
const fallbackCover = require('@/assets/shiur-covers/fallback.png');

export type RecordingFolderMetadata = {
  category?: string | null;
  categoryPath?: readonly { name: string }[];
  folderPath?: readonly { name: string }[];
};

export function recordingFolderLabel(recording: RecordingFolderMetadata): string {
  // The first Drive level is the rabbi's library. It already appears in the byline.
  const folders = recording.folderPath?.slice(1) ?? [];
  const path = folders.length > 1 ? folders : recording.categoryPath ?? [];
  const names = path.slice(-2).reverse().map(({ name }) => name.trim()).filter(Boolean);
  if (names.length) return [...new Set(names)].join(' ');
  return recording.category || folders[0]?.name || 'Torah';
}

type ApiRecording = RecordingFolderMetadata & {
  id: string;
  name: string;
  title?: string;
  rabbiName?: string | null;
  rabbiId?: string | null;
  rabbiPhotoUrl?: string | null;
  description?: string;
  streamUrl: string;
  coverUrl?: string | null;
  recordedDateLabel?: string | null;
  durationSeconds?: number | null;
  autoStartSeconds?: number;
  shiurStartSeconds?: number | null;
  shiurStartSource?: 'automatic' | 'manual' | null;
  shiurStartConfidence?: number | null;
  shiurSkipEnabled?: boolean;
};
export function toListenerRecording(recording: ApiRecording): ListenerRecording { return { id: recording.id, title: normalizeRecordingTitle(recording.title), speaker: recording.rabbiName || 'Shivti', rabbiId: recording.rabbiId ?? null, category: recordingFolderLabel(recording), description: recording.description, recordedDateLabel: recording.recordedDateLabel ?? null, durationSeconds: recording.durationSeconds, source: apiUrl(recording.streamUrl), coverUrl: recording.coverUrl ? apiUrl(recording.coverUrl) : recording.rabbiPhotoUrl ? apiUrl(recording.rabbiPhotoUrl) : null, coverAsset: fallbackCover, autoStartSeconds: recording.autoStartSeconds, shiurStartSeconds: recording.shiurStartSeconds ?? null, shiurStartSource: recording.shiurStartSource ?? null, shiurStartConfidence: recording.shiurStartConfidence ?? null, shiurSkipEnabled: recording.shiurSkipEnabled ?? (typeof recording.shiurStartSeconds === 'number' && recording.shiurStartSeconds > 0), }; }
export function getInstantListenerRecordings(): ListenerRecording[] {
  const home = getInstantHome<{ recordings?: ApiRecording[] }>();
  return (home?.recordings || []).map(toListenerRecording);
}
export async function loadListenerRecordings() {
  const payload = await fetchPublicJson<{ recordings?: ApiRecording[]; error?: string }>('/api/home?summary=1', 60_000);
  return (payload.recordings || []).map(toListenerRecording);
}
