import { Platform } from 'react-native';
import {
  BOOTSTRAP_COLLECTIONS,
  BOOTSTRAP_CONTRIBUTORS,
  BOOTSTRAP_HOME_SUMMARY,
} from '@/lib/bootstrap-snapshot';
import { getCachedPublicJson, seedPublicCache } from '@/lib/public-api-cache';
import { findSavedFolder } from '@/lib/public-catalog-fallback';
import { directoryFor } from '@/lib/category-catalog';
import { warmSearchIndex } from '@/lib/client-search';

export type SnapshotCatalog = {
  generatedAt?: string;
  home: typeof BOOTSTRAP_HOME_SUMMARY & { recordings: any[] };
  collections: any[];
  contributors: string[];
};

const CATALOG_STORAGE_KEY = 'shivti:catalog-snapshot:v1';
let fullCatalog: SnapshotCatalog | null = null;
let loadPromise: Promise<SnapshotCatalog | null> | null = null;
const listeners = new Set<() => void>();

function readStoredFullCatalog(): SnapshotCatalog | null {
  try {
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CATALOG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SnapshotCatalog;
    return parsed?.home?.recordings?.length ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredFullCatalog(snapshot: SnapshotCatalog) {
  try {
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return;
    localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota errors.
  }
}

function seedFromCatalog(snapshot: SnapshotCatalog, ttlMs = 300_000) {
  if (!snapshot?.home) return;
  seedPublicCache('/api/home?summary=1', snapshot.home, ttlMs);
  if (Array.isArray(snapshot.home.rabbis)) {
    const rabbis = snapshot.home.rabbis.filter((r: any) => r.enabled !== false);
    seedPublicCache('/api/rabbis', { rabbis }, ttlMs);
    for (const rabbi of rabbis) {
      seedPublicCache(`/api/rabbis/${encodeURIComponent(rabbi.id)}?summary=1`, { rabbi }, ttlMs);
    }
  }
  if (Array.isArray(snapshot.home.categories)) {
    seedPublicCache('/api/categories', { categories: snapshot.home.categories.filter((c: any) => !c.parentId) }, ttlMs);
  }
  if (Array.isArray(snapshot.collections)) {
    seedPublicCache('/api/collections', { collections: snapshot.collections }, ttlMs);
  }
  if (Array.isArray(snapshot.contributors)) {
    seedPublicCache('/api/contributors', { names: snapshot.contributors }, ttlMs);
  }
}

// Synchronous initialization on module load so every route gets instant data on frame 1.
const stored = readStoredFullCatalog();
if (stored) {
  fullCatalog = stored;
  seedFromCatalog(stored, 60_000);
} else {
  seedFromCatalog(
    {
      home: BOOTSTRAP_HOME_SUMMARY as unknown as SnapshotCatalog['home'],
      collections: [...BOOTSTRAP_COLLECTIONS],
      contributors: [...BOOTSTRAP_CONTRIBUTORS],
    },
    10_000,
  );
}

export function isFullCatalogReady() {
  const cached = getCachedPublicJson<{ recordings?: any[] }>('/api/home?summary=1', true);
  return Boolean(fullCatalog?.home?.recordings?.length || (cached?.recordings && cached.recordings.length > 50));
}

export function subscribeCatalogUpdate(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function loadFullCatalogSnapshot(): Promise<SnapshotCatalog | null> {
  if (fullCatalog) return Promise.resolve(fullCatalog);
  if (Platform.OS !== 'web' || typeof window === 'undefined') return Promise.resolve(null);
  if (loadPromise) return loadPromise;

  const preloaded = (window as unknown as { __SHIVTI_CATALOG_PROMISE__?: Promise<SnapshotCatalog | null> }).__SHIVTI_CATALOG_PROMISE__;
  const fetcher = preloaded || fetch('/shivti-catalog.json').then((r) => (r.ok ? (r.json() as Promise<SnapshotCatalog>) : null)).catch(() => null);

  loadPromise = fetcher.then((data) => {
    if (data?.home?.recordings?.length) {
      fullCatalog = data;
      seedFromCatalog(data, 60_000);
      writeStoredFullCatalog(data);
      listeners.forEach((fn) => fn());
      if (typeof setTimeout !== 'undefined') {
        setTimeout(() => {
          try { directoryFor(data.home as unknown as Parameters<typeof directoryFor>[0]); } catch { /* Ignore prewarm errors */ }
          try { warmSearchIndex(data.home.recordings, data.collections); } catch { /* Ignore search prewarm errors */ }
        }, 0);
      }
    }
    return fullCatalog;
  });
  return loadPromise;
}

if (Platform.OS === 'web' && typeof window !== 'undefined') {
  void loadFullCatalogSnapshot();
}

export function getInstantHome<T = any>(): T {
  return (getCachedPublicJson<T>('/api/home?summary=1', true) || fullCatalog?.home || BOOTSTRAP_HOME_SUMMARY) as T;
}

export function getInstantRabbis<T = any>(): T[] {
  const cached = getCachedPublicJson<{ rabbis?: T[] }>('/api/rabbis', true)?.rabbis;
  if (cached?.length) return cached;
  return (getInstantHome<{ rabbis?: T[] }>()?.rabbis || []) as T[];
}

export function getInstantCollections<T = any>(): T[] {
  const cached = getCachedPublicJson<{ collections?: T[] }>('/api/collections', true)?.collections;
  if (cached?.length) return cached;
  return (fullCatalog?.collections || BOOTSTRAP_COLLECTIONS) as T[];
}

export function getInstantContributors(): string[] {
  const cached = getCachedPublicJson<{ names?: string[] }>('/api/contributors', true)?.names;
  if (cached?.length) return cached;
  return fullCatalog?.contributors || BOOTSTRAP_CONTRIBUTORS;
}

export function getInstantRecordingDetails(id: string) {
  const cached = getCachedPublicJson<{ recording: any; related: any[] }>(`/api/recording-details/${encodeURIComponent(id)}`, true);
  if (cached?.recording?.id === id) return cached;
  const recordings = getInstantHome<{ recordings?: any[] }>()?.recordings || [];
  const recording = recordings.find((r) => r.id === id);
  if (!recording) return null;
  const related = recordings
    .filter((item) => item.id !== recording.id && ((item.rabbiId && item.rabbiId === recording.rabbiId) || (item.categoryId && item.categoryId === recording.categoryId)))
    .slice(0, 8);
  return { recording, related };
}

export function getInstantFolder(id: string) {
  const cached = getCachedPublicJson<any>(`/api/recordings/folder/${encodeURIComponent(id)}`, true);
  if (cached) return cached;
  const home = getInstantHome<{ recordings?: any[]; rabbis?: any[] }>();
  const recordings = home?.recordings || [];
  const saved = findSavedFolder(recordings, id);
  if (saved) return saved;
  const rabbi = (home?.rabbis || []).find((r) => r.id === id);
  const byRabbi = recordings.filter((r) => r.rabbiId === id);
  if (rabbi || byRabbi.length) {
    return {
      folder: { id, name: rabbi?.name || 'Recordings', parentId: '', recordingCount: byRabbi.length },
      folders: [],
      recordings: byRabbi,
    };
  }
  return null;
}

export function getInstantCollection(id: string) {
  const cached = getCachedPublicJson<any>(`/api/collections/${encodeURIComponent(id)}`, true);
  if (cached) return cached;
  const collection = getInstantCollections<any>().find((c) => c.id === id);
  if (!collection) return null;
  const recordings = getInstantHome<{ recordings?: any[] }>()?.recordings || [];
  const byId = new Map(recordings.map((r) => [r.id, r]));
  const items = (collection.recordingIds || []).map((rid: string) => byId.get(rid)).filter(Boolean);
  return { collection, recordings: items };
}
