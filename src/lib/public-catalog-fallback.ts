import { getCachedPublicJson } from '@/lib/public-api-cache';
import { CHANUKAH_CATEGORY_ID, matchesChanukahCatalogRecording } from '@/lib/chanukah-topic';

type CatalogCrumb = { id?: string; name: string; hotlineId?: string | null };
type CatalogRecording = {
  id: string;
  rabbiId?: string | null;
  categoryId?: string | null;
  categoryPath?: readonly { id?: string; name?: string }[];
  folderPath?: readonly CatalogCrumb[];
  recordedAt?: string | null;
  createdTime?: string | null;
  modifiedTime?: string | null;
};
type CatalogCategory = { id: string; name: string; parentId?: string | null };
type Catalog<R, C> = { recordings?: R[]; categories?: C[] };

function savedCatalog<R, C>() {
  return getCachedPublicJson<Catalog<R, C>>('/api/home?summary=1', true)
    || getCachedPublicJson<Catalog<R, C>>('/api/home', true);
}

export function findSavedFolder<R extends CatalogRecording>(recordings: readonly R[], id: string) {
  if (!id) return undefined;
  type Folder = { id: string; name: string; parentId: string; recordingCount: number; hotlineId?: string | null };
  let folder: Folder | undefined;
  const folders = new Map<string, Folder>();
  const direct = new Map<string, R>();
  const matching = new Set<string>();
  for (const recording of recordings) {
    const path = recording.folderPath;
    if (!path) continue;
    const index = path.findIndex(p => p.id === id);
    if (index < 0 || matching.has(recording.id)) continue;
    matching.add(recording.id);
    const match = path[index];
    folder ??= { id, name: match.name, hotlineId: match.hotlineId, parentId: path[index - 1]?.id || '', recordingCount: 0 };
    const child = path[index + 1];
    if (!child) direct.set(recording.id, recording);
    else if (child.id) {
      const saved = folders.get(child.id);
      if (saved) saved.recordingCount++;
      else folders.set(child.id, { id: child.id, name: child.name, hotlineId: child.hotlineId, parentId: id, recordingCount: 1 });
    }
  }
  if (!folder) return undefined;
  folder.recordingCount = matching.size;
  return { folder, folders: [...folders.values()], recordings: [...direct.values()] };
}

export function getSavedCatalogFolder<R extends CatalogRecording>(id: string) {
  return findSavedFolder(savedCatalog<R, never>()?.recordings || [], id);
}

export function getSavedRabbiOverview<R extends CatalogRecording>(id: string) {
  const matches = savedCatalog<R, never>()?.recordings?.filter(r => r.rabbiId === id);
  if (!matches?.length) return undefined;
  const time = (recording: R) => Date.parse(recording.recordedAt || recording.createdTime || recording.modifiedTime || '') || 0;
  const ordered = [...matches].sort((a, b) => time(b) - time(a));
  return { recordingCount: ordered.length, latestRecordings: ordered.slice(0, 8), recordingIds: ordered.map(r => r.id) };
}

export function getSavedCatalogCategory<R extends CatalogRecording, C extends CatalogCategory>(id: string) {
  const home = savedCatalog<R, C>();
  const categories = home?.categories || getCachedPublicJson<{ categories?: C[] }>('/api/categories', true)?.categories || [];
  const category = categories.find(c => c.id === id);
  if (!category) return undefined;
  const subcategories = categories.filter(c => c.parentId === id);
  const known = new Set<string>([id]);
  let pending = subcategories;
  while (pending.length) {
    const next: C[] = [];
    for (const child of pending) {
      if (known.has(child.id)) continue;
      known.add(child.id);
      next.push(...categories.filter(c => c.parentId === child.id));
    }
    pending = next;
  }
  // The live API also has holiday rules. Mirror Chanukah's exact matching
  // fields from the saved public catalog if the direct category API is down.
  const recordings = home?.recordings?.filter(r => (r.categoryId && known.has(r.categoryId)) || r.categoryPath?.some(c => c.id === id)
    || (id === CHANUKAH_CATEGORY_ID && matchesChanukahCatalogRecording(r)));
  return { category, subcategories, recordings: recordings?.length ? recordings : undefined };
}
