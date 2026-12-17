import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { PublicDirectory } from '@/components/public-site';
import { fetchPublicJson } from '@/lib/public-api-cache';
import { getInstantCollections, subscribeCatalogUpdate } from '@/lib/instant-catalog';

type Collection = { id: string; name?: string; title?: string; description?: string; recordingCount?: number };
export default function CollectionsPage() {
  const [items, setItems] = useState<Collection[] | null>(() => {
    const initial = getInstantCollections<Collection>();
    return initial.length ? initial : null;
  });
  useEffect(() => subscribeCatalogUpdate(() => {
    const next = getInstantCollections<Collection>();
    if (next.length) setItems(next);
  }), []);
  useEffect(() => {
    let active = true;
    fetchPublicJson<{ collections?: Collection[] }>('/api/collections', 60_000)
      .then((payload) => { if (active) setItems(payload.collections || []); })
      .catch(() => { if (active && !items) setItems([]); });
    return () => { active = false; };
  }, []);
  if (!items) return <View style={{ alignItems: 'center', flex: 1, justifyContent: 'center' }}><ActivityIndicator color="#2d6cdf" /></View>;
  return <PublicDirectory title="Collections" description="Curated paths for deeper Torah listening." items={items.map((item) => ({ ...item, name: item.title || item.name || 'Collection' }))} kind="collection" />;
}
