import { publicDesign as design } from '@/constants/public-design';
import { Link as RouterLink, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { getShiurSkipSeconds, useListenerActions, useListenerLibrary, useListenerPlayback, type ListenerRecording } from '@/components/listener-provider';
import { PublicHeader } from '@/components/public-site';
import { ContributorFooter } from '@/components/contributor-footer';
import { getInstantListenerRecordings, loadListenerRecordings } from '@/lib/public-recordings';
import { subscribeCatalogUpdate } from '@/lib/instant-catalog';

const Link: any = RouterLink;

export default function FavoritesScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const { favorites, recent } = useListenerLibrary();
  const { toggleFavorite, play, seekTo, resumePlayback, removeFromQueue, clearQueue } = useListenerActions();
  const { activeRecording, isPlaying, queue } = useListenerPlayback();
  const [tab, setTab] = useState<'favorites' | 'queue'>(() => (params.tab === 'queue' ? 'queue' : 'favorites'));
  useEffect(() => {
    if (params.tab === 'queue') setTab('queue');
    else if (params.tab === 'favorites') setTab('favorites');
  }, [params.tab]);
  const [recordings, setRecordings] = useState<ListenerRecording[]>(() => getInstantListenerRecordings());
  const [loading, setLoading] = useState(() => !getInstantListenerRecordings().length);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribeCatalogUpdate(() => {
    const next = getInstantListenerRecordings();
    if (next.length) {
      setRecordings(next);
      setLoading(false);
    }
  }), []);

  const load = useCallback(() => {
    const hasInitial = getInstantListenerRecordings().length > 0;
    setLoading(!hasInitial);
    setError(null);
    loadListenerRecordings()
      .then(setRecordings)
      .catch(() => { if (!hasInitial) setError('The Shivti library could not be reached. Check your connection and try again.'); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { void load(); }, [load]);

  const items = useMemo(() => {
    const favSet = new Set(favorites);
    return recordings.filter((recording) => favSet.has(recording.id));
  }, [favorites, recordings]);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.container}>
        <PublicHeader />
        <Text style={styles.eyebrow}>YOUR LIBRARY</Text>
        <Text style={styles.title}>My Library</Text>
        <Text style={styles.subtitle}>Saved shiurim, your listening history, and your up-next queue — all in one place.</Text>

        <View style={styles.tabs} accessibilityRole="tablist">
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'favorites' }}
            onPress={() => setTab('favorites')}
            style={[styles.tab, tab === 'favorites' && styles.tabActive]}
          >
            <Text style={[styles.tabText, tab === 'favorites' && styles.tabTextActive]}>
              Saved Shiurim ({items.length})
            </Text>
          </Pressable>
          <Link href="/recent" asChild>
            <Pressable accessibilityRole="tab" accessibilityState={{ selected: false }} style={styles.tab}>
              <Text style={styles.tabText}>Recently Played ({recent.length})</Text>
            </Pressable>
          </Link>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'queue' }}
            onPress={() => setTab('queue')}
            style={[styles.tab, tab === 'queue' && styles.tabActive]}
          >
            <Text style={[styles.tabText, tab === 'queue' && styles.tabTextActive]}>
              Up Next Queue ({queue.length})
            </Text>
          </Pressable>
        </View>

        {tab === 'queue' ? (
          queue.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Your listening queue is empty</Text>
              <Text style={styles.emptyText}>Tap the ＋ button on any shiur card to line up recordings for continuous listening.</Text>
              <View style={styles.emptyActions}>
                <Link href="/" asChild><Pressable style={styles.ctaPrimary}><Text style={styles.ctaPrimaryText}>Explore Featured Shiurim</Text></Pressable></Link>
                <Link href="/rabbis" asChild><Pressable style={styles.ctaSecondary}><Text style={styles.ctaSecondaryText}>Browse Rabbis</Text></Pressable></Link>
              </View>
            </View>
          ) : (
            <View style={styles.list}>
              <View style={styles.queueHeader}>
                <Text style={styles.queueCount}>{queue.length} {queue.length === 1 ? 'shiur' : 'shiurim'} queued</Text>
                <Pressable accessibilityRole="button" onPress={clearQueue} style={styles.clearBtn}>
                  <Text style={styles.clearBtnText}>Clear queue</Text>
                </Pressable>
              </View>
              {queue.map((recording) => {
                const active = activeRecording?.id === recording.id;
                return (
                  <View key={recording.id} style={styles.row}>
                    {recording.coverUrl ? <Image source={{ uri: recording.coverUrl }} style={styles.artwork} transition={0} /> : <View style={[styles.artwork, styles.artworkFallback]} />}
                    <View style={styles.copy}>
                      <Link href={`/recordings/${encodeURIComponent(recording.id)}`} asChild>
                        <Pressable accessibilityRole="link"><Text style={styles.recordingTitle}>{recording.title}</Text></Pressable>
                      </Link>
                      <Text style={styles.meta}>{recording.speaker}{recording.durationSeconds && recording.durationSeconds > 0 ? ` · ${formatDuration(recording.durationSeconds)}` : ''}</Text>
                    </View>
                    <Pressable accessibilityLabel="Remove from queue" onPress={() => removeFromQueue(recording.id)} style={styles.removeBtn}>
                      <Text style={styles.removeBtnText}>×</Text>
                    </Pressable>
                    <Pressable accessibilityLabel={active && isPlaying ? 'Pause' : 'Play'} onPress={() => play(recording, queue)} style={styles.play}>
                      <Text style={styles.playText}>{active && isPlaying ? 'Ⅱ' : '▶'}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )
        ) : loading ? (
          <ActivityIndicator color={design.colors.accent} style={styles.loading} />
        ) : error ? (
          <View style={styles.errorPanel}>
            <Text style={styles.error}>{error}</Text>
            <Pressable onPress={load} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No saved shiurim yet</Text>
            <Text style={styles.emptyText}>Tap the star (☆) on any shiur to bookmark it here for easy return.</Text>
            <View style={styles.emptyActions}>
              <Link href="/" asChild><Pressable style={styles.ctaPrimary}><Text style={styles.ctaPrimaryText}>Explore Featured Shiurim</Text></Pressable></Link>
              <Link href="/rabbis" asChild><Pressable style={styles.ctaSecondary}><Text style={styles.ctaSecondaryText}>Browse Rabbis</Text></Pressable></Link>
            </View>
          </View>
        ) : (
          items.map((recording) => {
            const skipSeconds = getShiurSkipSeconds(recording);
            const active = activeRecording?.id === recording.id;
            return (
              <View key={recording.id} style={styles.row}>
                {recording.coverUrl ? <Image source={{ uri: recording.coverUrl }} style={styles.artwork} transition={0} /> : <View style={[styles.artwork, styles.artworkFallback]} />}
                <View style={styles.copy}>
                  <Link href={`/recordings/${encodeURIComponent(recording.id)}`} asChild>
                    <Pressable accessibilityRole="link"><Text style={styles.recordingTitle}>{recording.title}</Text></Pressable>
                  </Link>
                  <Text style={styles.meta}>
                    {recording.speaker} · {recording.category}{recording.durationSeconds && recording.durationSeconds > 0 ? ` · ${formatDuration(recording.durationSeconds)}` : ''}
                  </Text>
                </View>
                {skipSeconds !== null && (
                  <Pressable onPress={() => { if (active) { seekTo(skipSeconds); if (!isPlaying) resumePlayback(); } else play(recording, items, skipSeconds); }} style={styles.skip}>
                    <Text style={styles.skipText}>Skip to Shiur</Text>
                  </Pressable>
                )}
                <Pressable accessibilityLabel="Remove from saved" onPress={() => toggleFavorite(recording.id)} style={styles.starBtn}>
                  <Text style={styles.star}>★</Text>
                </Pressable>
                <Pressable accessibilityLabel={active && isPlaying ? 'Pause' : 'Play'} onPress={() => play(recording, items)} style={styles.play}>
                  <Text style={styles.playText}>{active && isPlaying ? 'Ⅱ' : '▶'}</Text>
                </Pressable>
              </View>
            );
          })
        )}

        <ContributorFooter />
      </ScrollView>
    </SafeAreaView>
  );
}

function formatDuration(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  safe: { backgroundColor: design.colors.canvas, flex: 1 },
  container: { alignSelf: 'center', maxWidth: 1320, paddingHorizontal: 24, paddingBottom: 230, width: '100%' },
  eyebrow: { color: design.colors.accent, fontSize: 10, fontWeight: '800', letterSpacing: 1.8, marginTop: 32 },
  title: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 38, fontWeight: '400', letterSpacing: -1, lineHeight: 46, marginTop: 8 },
  subtitle: { color: design.colors.muted, fontSize: 15, lineHeight: 22, marginTop: 8, maxWidth: 640 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 22, marginBottom: 10 },
  tab: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 11 },
  tabActive: { backgroundColor: design.colors.navy, borderColor: design.colors.navy },
  tabText: { color: design.colors.muted, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: design.colors.surface },
  list: { marginTop: 6 },
  queueHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, marginBottom: 4 },
  queueCount: { color: design.colors.muted, fontSize: 13, fontWeight: '600' },
  clearBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: design.colors.tint },
  clearBtnText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  loading: { marginTop: 40 },
  emptyCard: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderWidth: 1, borderRadius: 20, marginTop: 20, padding: 28, maxWidth: 640 },
  emptyTitle: { color: design.colors.ink, fontSize: 20, fontWeight: '700' },
  emptyText: { color: design.colors.muted, fontSize: 14, lineHeight: 22, marginTop: 8 },
  emptyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18 },
  ctaPrimary: { backgroundColor: design.colors.accent, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 12 },
  ctaPrimaryText: { color: design.colors.surface, fontSize: 13, fontWeight: '700' },
  ctaSecondary: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 12 },
  ctaSecondaryText: { color: design.colors.accentInk, fontSize: 13, fontWeight: '700' },
  errorPanel: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 12, borderWidth: 1, marginTop: 24, padding: 16 },
  error: { color: '#8f2d2d', lineHeight: 20 },
  retry: { alignSelf: 'flex-start', backgroundColor: design.colors.accent, borderRadius: 8, marginTop: 12, paddingHorizontal: 12, paddingVertical: 9 },
  retryText: { color: design.colors.surface, fontWeight: '800' },
  row: { alignItems: 'center', backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 18, borderWidth: 1, flexDirection: 'row', gap: 12, marginTop: 14, padding: 16 },
  artwork: { backgroundColor: design.colors.tint, borderRadius: 10, height: 52, width: 52 },
  artworkFallback: { opacity: 0.65 },
  copy: { flex: 1, minWidth: 0 },
  recordingTitle: { color: design.colors.ink, fontSize: 15, fontWeight: '700', textAlign: 'left' },
  meta: { color: design.colors.muted, fontSize: 12, marginTop: 5, textAlign: 'left' },
  skip: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7 },
  skipText: { color: design.colors.accentInk, fontSize: 10, fontWeight: '800' },
  starBtn: { padding: 6 },
  star: { color: design.colors.accent, fontSize: 21 },
  removeBtn: { alignItems: 'center', justifyContent: 'center', width: 36, height: 36, borderRadius: 18, backgroundColor: design.colors.canvas },
  removeBtnText: { color: design.colors.muted, fontSize: 20, fontWeight: '700' },
  play: { alignItems: 'center', backgroundColor: design.colors.accent, borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  playText: { color: design.colors.surface, fontWeight: '800' },
});
