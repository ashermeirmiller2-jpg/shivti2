import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { PublicRecordingList } from '@/components/public-site';
import { fetchPublicJson } from '@/lib/public-api-cache';
import { getInstantCollection, subscribeCatalogUpdate } from '@/lib/instant-catalog';

type Recording = { id: string; name: string; title?: string; streamUrl: string; coverUrl?: string | null; rabbiName?: string | null; category?: string };
type CollectionPayload = { collection?: { title?: string; name?: string; description?: string }; recordings?: Recording[] };

export default function CollectionPage() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [payload, setPayload] = useState<CollectionPayload | null>(() => (id ? getInstantCollection(id) : null));
  useEffect(() => subscribeCatalogUpdate(() => {
    if (id) setPayload((prev) => prev || getInstantCollection(id));
  }), [id]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    setPayload(getInstantCollection(id));
    fetchPublicJson<CollectionPayload>(`/api/collections/${encodeURIComponent(id)}`, 60_000)
      .then((value) => { if (active) setPayload(value); })
      .catch(() => { if (active) setPayload((prev) => prev || { recordings: [] }); });
    return () => { active = false; };
  }, [id]);
  if (!payload) return <View style={{ alignItems: 'center', flex: 1, justifyContent: 'center' }}><ActivityIndicator color="#2d6cdf" /></View>;
  return <PublicRecordingList title={payload.collection?.title || payload.collection?.name || 'Collection'} description={payload.collection?.description} recordings={payload.recordings || []} sectionLabel="Collections" sectionHref="/collections" itemNoun="collection" />;
}
