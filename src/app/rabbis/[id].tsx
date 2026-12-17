import { useRecordingSort } from '@/components/recording-sort';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { useListenerActions, useListenerLibrary } from '@/components/listener-provider';
import { PublicHeader, RecordingCard, type Recording } from '@/components/public-site';
import { ContributorFooter } from '@/components/contributor-footer';
import { PublicIcon } from '@/components/public-icon';
import { publicDesign as design } from '@/constants/public-design';
import { fetchPublicJson, getCachedPublicJson } from '@/lib/public-api-cache';
import { getInstantFolder, getInstantRabbis, subscribeCatalogUpdate } from '@/lib/instant-catalog';
import { getSavedCatalogFolder, getSavedRabbiOverview } from '@/lib/public-catalog-fallback';
import { warmAudioBatch } from '@/lib/audio-player';
import { apiUrl, toListenerRecording } from '@/lib/public-recordings';
import { normalizeRecordingTitle } from '@/lib/recording-title';

type Rabbi = { hotlineId?: string | null; id: string; name: string; description: string; biography: string; photoUrl: string | null };
type Folder = { hotlineId?: string | null; id: string; name: string; recordingCount?: number };
type FolderPayload = { folder?: Folder; recordings?: Recording[]; folders?: Folder[] };
type Overview = { recordingCount: number; latestRecordings: Recording[]; recordingIds: string[] };
function readTrail(value?: string | string[]): Folder[] {
  try {
    const parsed = JSON.parse(Array.isArray(value) ? value[0] : value || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item?.id === 'string' && typeof item?.name === 'string').slice(0, 12) : [];
  } catch { return []; }
}

function findInstantRabbi(id: string): Rabbi | null {
  return getInstantRabbis<Rabbi>().find((r) => r.id === id || r.name === id) || null;
}

export default function RabbiProfile() {
  const { id, path } = useLocalSearchParams<{ id: string; path?: string }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const narrow = width < 650;
  const trail = useMemo(() => readTrail(path), [path]);
  const currentFolderId = trail.at(-1)?.id || id;
  const profilePath = `/api/rabbis/${encodeURIComponent(id || '')}?summary=1`;
  const overviewPath = `/api/rabbis/${encodeURIComponent(id || '')}?overview=1`;
  const levelPath = `/api/recordings/folder/${encodeURIComponent(currentFolderId || '')}`;
  const [rabbi, setRabbi] = useState<Rabbi | null>(() => getCachedPublicJson<{ rabbi: Rabbi }>(profilePath, true)?.rabbi || findInstantRabbi(id || '') || null);
  const [overview, setOverview] = useState<Overview | null>(() => getCachedPublicJson<Overview>(overviewPath, true) || getSavedRabbiOverview<Recording>(id || '') || null);
  const [level, setLevel] = useState<FolderPayload | null>(() => getCachedPublicJson<FolderPayload>(levelPath, true) || getInstantFolder(currentFolderId || '') || getSavedCatalogFolder<Recording>(currentFolderId || '') || null);
  const [error, setError] = useState<string | null>(null);
  const [levelError, setLevelError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [folderQuery, setFolderQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(4);
  const [showBiography, setShowBiography] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const { recent, positions } = useListenerLibrary();
  const { play } = useListenerActions();
  const mountedProfileKey = useRef(`${id}:${retry}`);
  const mountedLevelKey = useRef(`${currentFolderId}:${retry}`);

  useEffect(() => {
    const expandTimer = setTimeout(() => setVisibleCount((current) => (current < 24 ? 24 : current)), 80);
    return () => clearTimeout(expandTimer);
  }, [currentFolderId]);

  useEffect(() => subscribeCatalogUpdate(() => {
    setRabbi((prev) => prev || findInstantRabbi(id || ''));
    setOverview((prev) => prev || getSavedRabbiOverview<Recording>(id || '') || null);
    setLevel((prev) => prev || getInstantFolder(currentFolderId || '') || getSavedCatalogFolder<Recording>(currentFolderId || '') || null);
  }), [id, currentFolderId]);

  useEffect(() => {
    let active = true;
    const key = `${id}:${retry}`;
    const hasInitial = mountedProfileKey.current === key;
    mountedProfileKey.current = key;
    const instantRabbi = hasInitial ? rabbi : (getCachedPublicJson<{ rabbi: Rabbi }>(profilePath, true)?.rabbi || findInstantRabbi(id || '') || null);
    if (!hasInitial) {
      const instantOverview = getCachedPublicJson<Overview>(overviewPath, true) || getSavedRabbiOverview<Recording>(id || '') || null;
      setRabbi(instantRabbi);
      setOverview(instantOverview);
      setError(null);
    }
    fetchPublicJson<{ rabbi: Rabbi }>(profilePath)
      .then((payload) => { if (active) setRabbi(payload.rabbi); })
      .catch(() => { if (active && !instantRabbi) setError('The profile could not refresh. Please try again.'); });
    fetchPublicJson<Overview>(overviewPath)
      .then((payload) => { if (active) setOverview(payload); })
      .catch(() => { /* The folder library remains independently available. */ });
    return () => { active = false; };
  }, [id, profilePath, overviewPath, retry]);
  useEffect(() => {
    let active = true;
    const key = `${currentFolderId}:${retry}`;
    const hasInitial = mountedLevelKey.current === key;
    mountedLevelKey.current = key;
    const instantLevel = hasInitial ? level : (getCachedPublicJson<FolderPayload>(levelPath, true) || getInstantFolder(currentFolderId || '') || getSavedCatalogFolder<Recording>(currentFolderId || '') || null);
    if (!hasInitial) {
      setLevel(instantLevel);
      setLevelError(null);
      setFolderQuery('');
      setVisibleCount(4);
    }
    fetchPublicJson<FolderPayload>(levelPath)
      .then((payload) => { if (active) setLevel(payload); })
      .catch(() => { if (active && !instantLevel) setLevelError('This folder could not refresh. Please try again.'); });
    return () => { active = false; };
  }, [currentFolderId, levelPath, retry]);

  const navigate = (next: Folder[]) => router.push({ pathname: '/rabbis/[id]', params: { id, path: JSON.stringify(next) } });
  const resumeId = recent.find((recordingId) => positions[recordingId] > 5 && overview?.recordingIds.includes(recordingId)
    && !overview.latestRecordings.some((item) => item.id === recordingId && item.durationSeconds && positions[recordingId] >= item.durationSeconds - 15));
  const resumeRecording = overview?.latestRecordings.find((item) => item.id === resumeId);
  async function resume() {
    if (!resumeId || resuming) return;
    setResuming(true);
    setResumeError(null);
    try {
      const recording = resumeRecording || (await fetchPublicJson<{ recording: Recording }>(`/api/recording-details/${encodeURIComponent(resumeId)}`)).recording;
      play(toListenerRecording(recording), [toListenerRecording(recording)], positions[resumeId]);
    } catch { setResumeError('Unable to resume this shiur. Please try again.'); }
    finally { setResuming(false); }
  }
  const needle = folderQuery.trim().toLocaleLowerCase();
  const folders = useMemo(() => (level?.folders || []).filter((item) => !needle || item.name.toLocaleLowerCase().includes(needle)), [level?.folders, needle]);
  const recordings = useMemo(() => (level?.recordings || []).filter((item) => !needle || normalizeRecordingTitle(item.title).toLocaleLowerCase().includes(needle)), [level?.recordings, needle]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const candidates = [...(overview?.latestRecordings || []).slice(0, 6), ...recordings.slice(0, 10)];
    if (!candidates.length) return;
    const timer = setTimeout(() => {
      warmAudioBatch(candidates.map((r) => toListenerRecording(r).source), { decodeLimit: 4, headLimit: 14 });
    }, 50);
    return () => clearTimeout(timer);
  }, [overview?.latestRecordings, recordings]);
  const recordingSort=useRecordingSort(recordings);
  const total = overview?.recordingCount ?? level?.folder?.recordingCount;
  const countLabel = typeof total === 'number' ? `${total.toLocaleString()} shiurim` : 'Shiur library';
  const retryButton = <Pressable accessibilityRole="button" onPress={() => setRetry((value) => value + 1)} style={styles.outlineButton}><Text style={styles.outlineText}>Try again</Text></Pressable>;

  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}><View style={styles.shell}>
    <PublicHeader query={query} setQuery={setQuery} />
    <View accessibilityLabel="Folder navigation" style={styles.breadcrumbs}>
      <Pressable accessibilityRole="link" onPress={() => router.push('/rabbis')} style={styles.crumbButton}><Text style={styles.crumb}>Rabbis</Text></Pressable>
      {rabbi && <><PublicIcon name="right" size={13} /><Pressable accessibilityRole="link" onPress={() => navigate([])} style={styles.crumbButton}><Text style={[styles.crumb, !trail.length && styles.crumbCurrent]}>{rabbi.name}</Text></Pressable></>}
      {trail.map((folder, index) => <View key={folder.id} style={styles.crumbPair}><PublicIcon name="right" size={13} /><Pressable accessibilityRole="link" onPress={() => navigate(trail.slice(0, index + 1))} style={styles.crumbButton}><Text style={[styles.crumb, index === trail.length - 1 && styles.crumbCurrent]}>{folder.name}</Text></Pressable></View>)}
    </View>
    {!rabbi && !error && <View style={styles.loading}><ActivityIndicator color={design.colors.accent} /><Text style={styles.body}>Loading profile…</Text></View>}
    {error && <View accessibilityRole="alert" style={styles.notice}><Text style={styles.body}>{error}</Text>{retryButton}</View>}
    {rabbi && <>
      <View style={[styles.hero, narrow && styles.heroNarrow]}>
        {rabbi.photoUrl ? (Platform.OS === 'web' ? <img alt={rabbi.name} decoding="async" loading="lazy" src={apiUrl(rabbi.photoUrl)} style={{ ...(narrow ? styles.photoNarrow : styles.photo), objectFit: 'cover', objectPosition: 'center top', display: 'block' } as any} /> : <Image source={{ uri: apiUrl(rabbi.photoUrl) }} contentFit="cover" contentPosition="top" cachePolicy="memory-disk" accessibilityLabel={rabbi.name} style={[styles.photo, narrow && styles.photoNarrow]} />) : <View style={[styles.photo, styles.initialPhoto, narrow && styles.photoNarrow]}><Text style={styles.initials}>{rabbi.name.replace(/^Rabbi\s+/i, '').split(/\s+/).map((word) => word[0]).slice(0, 2).join('')}</Text></View>}
        <View style={styles.heroCopy}><Text style={styles.eyebrow}>THE SHIVTI TORAH LIBRARY</Text><Text accessibilityRole="header" style={[styles.title, narrow && styles.titleNarrow]}>{rabbi.name}</Text>
          {rabbi.hotlineId && <Text selectable style={styles.heroHotlineId}>Hotline ID · {rabbi.hotlineId}#</Text>}
          {Boolean(rabbi.description) && <Text style={styles.heroDescription}>{rabbi.description}</Text>}
          <View style={styles.heroMeta}><Text style={styles.countPill}>{countLabel}</Text>{Boolean(rabbi.biography) && <Pressable accessibilityRole="button" accessibilityState={{ expanded: showBiography }} onPress={() => setShowBiography((value) => !value)} style={styles.bioButton}><Text style={styles.bioLink}>{showBiography ? 'Close biography' : 'About the Rabbi'}</Text><PublicIcon name={showBiography ? 'left' : 'right'} size={15} color={design.colors.onNavy} /></Pressable>}</View>
        </View>
      </View>
      {showBiography && <View style={styles.biography}><Text style={styles.body}>{rabbi.biography}</Text></View>}
      {!trail.length && resumeId && <View style={[styles.resumeCard, narrow && styles.resumeNarrow]}>
        <View style={styles.resumeCopy}><Text style={styles.eyebrowAccent}>CONTINUE LISTENING</Text><Text style={styles.resumeTitle}>{resumeRecording ? normalizeRecordingTitle(resumeRecording.title) : `Your last shiur from ${rabbi.name}`}</Text><Text style={styles.body}>Pick up at {formatPosition(positions[resumeId])}</Text>{resumeError && <Text accessibilityRole="alert" style={styles.body}>{resumeError}</Text>}</View>
        <Pressable accessibilityRole="button" disabled={resuming} onPress={resume} style={styles.primaryButton}>{resuming ? <ActivityIndicator color={design.colors.surface} /> : <PublicIcon name="play" size={17} color={design.colors.surface} filled />}<Text style={styles.primaryText}>{resuming ? 'Loading…' : 'Resume shiur'}</Text></Pressable>
      </View>}
      {!trail.length && Boolean(overview?.latestRecordings.length) && <View style={styles.section}>
        <View style={styles.sectionHeading}><Text accessibilityRole="header" style={styles.heading}>Latest shiurim</Text><Text style={styles.muted}>Newly recorded</Text></View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.latestShelf}>{overview!.latestRecordings.slice(0, 6).map((recording) => <RecordingCard key={recording.id} recording={recording} />)}</ScrollView>
      </View>}
      <View style={styles.section}>
        <View style={styles.sectionHeading}><View style={styles.sectionCopy}><Text accessibilityRole="header" style={styles.heading}>{trail.at(-1)?.name || 'Browse the library'}</Text><Text style={styles.body}>{trail.length ? 'Choose a folder or listen below.' : 'Explore topics, series, and years.'}</Text></View>
          <View style={[styles.searchBox, Platform.OS === 'web' && styles.searchBoxUnboxed]}><PublicIcon name="search" size={18} /><TextInput accessibilityLabel="Find a folder or shiur on this page" placeholder="Find a folder or shiur…" placeholderTextColor={design.colors.muted} value={folderQuery} onChangeText={(value) => { setFolderQuery(value); setVisibleCount(24); }} style={styles.searchInput} /></View>
        </View>
        {levelError && <View accessibilityRole="alert" style={styles.notice}><Text style={styles.body}>{level ? 'Showing saved recordings. This folder could not refresh.' : levelError}</Text>{retryButton}</View>}
        {!level && !levelError && <View style={styles.loading}><ActivityIndicator color={design.colors.accent} /><Text style={styles.body}>Loading the library…</Text></View>}
        {folders.length > 0 && <View style={styles.folderGrid}>{folders.map((folder) => <Pressable key={folder.id} accessibilityRole="link" onPress={() => navigate([...trail, folder])} style={({ pressed }) => [styles.folderCard, narrow && styles.folderNarrow, pressed && styles.pressed]}>
          <View style={styles.folderTop}><View style={styles.folderBadge}><Text style={styles.folderBadgeText}>{/^57\d{2}$/.test(folder.name) ? 'YEAR' : 'FOLDER'}</Text></View><PublicIcon name="right" size={18} /></View><Text numberOfLines={2} style={styles.folderName}>{folder.name}</Text>{folder.hotlineId && <Text selectable style={styles.hotlineId}>Hotline ID · {folder.hotlineId}#</Text>}<Text style={styles.folderCount}>{typeof folder.recordingCount === 'number' ? `${folder.recordingCount.toLocaleString()} ${folder.recordingCount === 1 ? 'shiur' : 'shiurim'}` : 'Explore shiurim'}</Text>
        </Pressable>)}</View>}
        {recordings.length > 0 && <View style={styles.recordings}><Text style={styles.resultsCount}>{recordings.length.toLocaleString()} {recordings.length === 1 ? 'shiur' : 'shiurim'}{folders.length ? ' in this folder' : ''}</Text>{recordingSort.control}{recordingSort.sorted.slice(0, visibleCount).map((recording) => <RecordingCard key={recording.id} recording={recording} compact />)}{visibleCount < recordings.length && <Pressable accessibilityRole="button" onPress={() => setVisibleCount((value) => value + 24)} style={styles.outlineButton}><Text style={styles.outlineText}>Show more shiurim · {(recordings.length - visibleCount).toLocaleString()} remaining</Text></Pressable>}</View>}
        {level && !folders.length && !recordings.length && <View style={styles.empty}><Text style={styles.heading}>{needle ? 'No matches here' : 'No shiurim here yet'}</Text><Text style={styles.body}>{needle ? 'Try a different name, or open another folder.' : 'Check another folder for more shiurim.'}</Text>{needle && <Pressable accessibilityRole="button" onPress={() => setFolderQuery('')} style={styles.outlineButton}><Text style={styles.outlineText}>Clear search</Text></Pressable>}</View>}
      </View>
    </>}
    <ContributorFooter />
  </View></ScrollView>;
}
function formatPosition(seconds: number) { return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`; }
const styles = StyleSheet.create({
  heroHotlineId: { color: '#9ce3db', fontSize: 14, fontWeight: '700', marginTop: 4, fontVariant: ['tabular-nums'] },
  hotlineId: { color: design.colors.accentInk, fontSize: 13, fontWeight: '600', marginTop: 9, fontVariant: ['tabular-nums'] },
  page: { flex: 1, backgroundColor: design.colors.canvas }, pageContent: { paddingBottom: 220 }, shell: { alignSelf: 'center', width: '100%', maxWidth: 1248, paddingHorizontal: 24, paddingTop: 24 },
  breadcrumbs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4, marginBottom: 18, marginTop: 10 }, crumbPair: { flexDirection: 'row', alignItems: 'center', gap: 4 }, crumbButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 5 }, crumb: { fontSize: 14, color: design.colors.muted }, crumbCurrent: { color: design.colors.accentInk, fontWeight: '700' },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 30, padding: 32, borderRadius: 26, backgroundColor: design.colors.navy, overflow: 'hidden' }, heroNarrow: { gap: 18, padding: 22, alignItems: 'flex-start', flexDirection: 'column' }, photo: { height: 164, width: 148, borderRadius: 18, backgroundColor: design.colors.navyRaised }, photoNarrow: { height: 100, width: 92, borderRadius: 14 }, initialPhoto: { alignItems: 'center', justifyContent: 'center' }, initials: { color: design.colors.mint, fontSize: 38, fontWeight: '600' }, heroCopy: { flex: 1, gap: 12 },
  eyebrow: { fontSize: 11, letterSpacing: 1.8, color: design.colors.onNavy, fontWeight: '700' }, title: { color: design.colors.surface, fontFamily: design.editorialFont, fontSize: 40, lineHeight: 48 }, titleNarrow: { fontSize: 32, lineHeight: 39 }, heroDescription: { color: design.colors.onNavy, fontSize: 15, lineHeight: 23, maxWidth: 680 }, heroMeta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 16, marginTop: 2 }, countPill: { color: design.colors.mint, backgroundColor: design.colors.navyRaised, fontSize: 13, fontWeight: '600', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 }, bioButton: { flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 44 }, bioLink: { fontSize: 14, color: design.colors.onNavy }, biography: { backgroundColor: design.colors.surface, borderRadius: 16, padding: 22, marginTop: 12 },
  section: { marginTop: 38 }, sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginBottom: 18 }, sectionCopy: { gap: 5 }, heading: { fontSize: 24, lineHeight: 31, color: design.colors.ink, fontFamily: design.editorialFont }, body: { color: design.colors.muted, fontSize: 14, lineHeight: 22 }, muted: { fontSize: 13, color: design.colors.muted }, latestShelf: { gap: 16, paddingBottom: 6 },
  resumeCard: { padding: 22, marginTop: 22, borderRadius: 18, borderColor: design.colors.border, borderWidth: 1, backgroundColor: design.colors.surface, flexDirection: 'row', alignItems: 'center', gap: 20 }, resumeNarrow: { flexDirection: 'column', alignItems: 'stretch' }, resumeCopy: { flex: 1, gap: 6 }, eyebrowAccent: { fontSize: 11, fontWeight: '700', color: design.colors.accentInk, letterSpacing: 1.4 }, resumeTitle: { fontSize: 18, color: design.colors.ink, fontWeight: '600', lineHeight: 25 }, primaryButton: { minHeight: 46, borderRadius: 12, backgroundColor: design.colors.accent, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10 }, primaryText: { fontSize: 14, fontWeight: '700', color: design.colors.surface },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: design.colors.surface, borderColor: design.colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 46, maxWidth: 340, flexGrow: 1 }, searchBoxUnboxed: { backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0, paddingHorizontal: 0 }, searchInput: { minWidth: 0, flex: 1, minHeight: 44, color: design.colors.ink, fontSize: 14 },
  folderGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 }, folderCard: { flexBasis: 245, flexGrow: 1, maxWidth: 360, minHeight: 152, borderRadius: 18, borderWidth: 1, borderColor: design.colors.border, padding: 20, backgroundColor: design.colors.surface }, folderNarrow: { flexBasis: '45%', padding: 16 }, folderTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }, folderBadge: { borderRadius: 6, backgroundColor: design.colors.tint, paddingHorizontal: 8, paddingVertical: 5 }, folderBadgeText: { color: design.colors.accentInk, fontSize: 10, fontWeight: '700', letterSpacing: 1 }, folderName: { color: design.colors.ink, fontSize: 17, lineHeight: 23, fontWeight: '600' }, folderCount: { color: design.colors.muted, fontSize: 13, marginTop: 6 }, pressed: { backgroundColor: design.colors.tint }, recordings: { gap: 12, marginTop: 22 }, resultsCount: { fontSize: 14, color: design.colors.muted, marginBottom: 2 },
  loading: { alignItems: 'center', gap: 12, paddingVertical: 36 }, notice: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'center', justifyContent: 'space-between', marginVertical: 14, padding: 16, borderRadius: 12, backgroundColor: design.colors.tint }, outlineButton: { alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: 18, paddingVertical: 10, borderColor: design.colors.border, borderWidth: 1, borderRadius: 10, backgroundColor: design.colors.surface }, outlineText: { color: design.colors.accentInk, fontSize: 14, fontWeight: '600' }, empty: { paddingVertical: 36, gap: 12, alignItems: 'center' },
});
