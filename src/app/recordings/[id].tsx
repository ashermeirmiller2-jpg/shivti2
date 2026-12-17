import { triggerDownload } from '@/lib/download-recording';
import { publicDesign as design } from '@/constants/public-design';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useListenerActions, useListenerLibrary, useListenerPlayback } from '@/components/listener-provider';
import { normalizeRecordingTitle } from '@/lib/recording-title';
import { recordingFolderLabel, toListenerRecording } from '@/lib/public-recordings';
import { recordingBrowseHref, RecordingRabbiLabel, RecordingTopicLabel, type RecordingBrowseMetadata } from '@/components/recording-browse-metadata';
import { apiUrl } from '@/lib/api';
import { ShiurStudy, usePlayShiurForStudy } from '@/components/shiur-study';
import { fetchPublicJson, getCachedPublicJson } from '@/lib/public-api-cache';
import { warmAudioBatch, warmAudioSource } from '@/lib/audio-player';
import { PublicHeader } from '@/components/public-site';
import { ContributorFooter } from '@/components/contributor-footer';
import { getInstantRecordingDetails, subscribeCatalogUpdate } from '@/lib/instant-catalog';

type Recording = RecordingBrowseMetadata & {
  id: string;
  name: string;
  title?: string;
  streamUrl: string;
  hotlineId?: string | null;
  shiurNumber?: string | null;
  coverUrl?: string | null;
  rabbiPhotoUrl?: string | null;
  recordedDateLabel?: string | null;
  durationSeconds?: number | null;
  description?: string;
  shiurStartSeconds?: number | null;
  shiurStartSource?: 'automatic' | 'manual' | null;
  shiurStartConfidence?: number | null;
  shiurSkipEnabled?: boolean;
};


export default function RecordingDetailsPage() {
  const { id, study } = useLocalSearchParams<{ id?: string; study?: string }>();
  const validId = typeof id === 'string' && /^[-A-Za-z0-9_:]{1,180}$/.test(id) ? id : null;
  const router = useRouter();
  const { play, toggleFavorite, addToQueue, seekTo, resumePlayback } = useListenerActions();
  const { activeRecording, isPlaying } = useListenerPlayback();
  const { isFavorite } = useListenerLibrary();
  const playForStudy = usePlayShiurForStudy();
  const [details, setDetails] = useState<{recording:Recording;related:Recording[]} | null>(() => (validId ? getInstantRecordingDetails(validId) : null));
  const [failedId, setFailedId] = useState<string | null>(null);
  const [slowId, setSlowId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const recording = details && details.recording.id === validId ? details.recording : null;
  const related = recording ? details?.related ?? [] : [];
  useEffect(() => {
    if (Platform.OS !== 'web' || !validId) return;
    if (recording) {
      warmAudioSource(toListenerRecording(recording).source, 'auto');
      if (related.length) warmAudioBatch(related.slice(0, 4).map((r) => toListenerRecording(r).source), { decodeLimit: 1, headLimit: 4 });
      return;
    }
    if (!validId.startsWith('torahanytime-') && !validId.startsWith('lakewood-')) {
      warmAudioSource(apiUrl(`/api/recordings/${encodeURIComponent(validId)}`), 'auto');
    }
  }, [validId, recording?.id, related.length]);
  useEffect(() => subscribeCatalogUpdate(() => {
    if (validId) setDetails((prev) => (prev && prev.recording.id === validId ? prev : getInstantRecordingDetails(validId)));
  }), [validId]);
  useEffect(() => {
    if (!validId) return;
    const instant = getInstantRecordingDetails(validId);
    setDetails(instant);
    let current = true;
    setSlowId(null);
    setFailedId(null);
    const slowTimer = setTimeout(() => { if (current) setSlowId(validId); }, 10000);
    fetchPublicJson<{ recording?: Recording; related?: Recording[] }>(`/api/recording-details/${encodeURIComponent(validId)}`, 60_000)
      .then((data) => {
        if (data.recording?.id !== validId) throw Error('Recording details unavailable');
        if (current) setDetails({ recording: data.recording, related: Array.isArray(data.related) ? data.related : [] });
      })
      .catch(() => { if (current && !instant) setFailedId(validId); })
      .finally(() => clearTimeout(slowTimer));
    return () => { current = false; clearTimeout(slowTimer); };
  }, [validId, attempt]);
  const title = normalizeRecordingTitle(recording?.title) || 'Recording';
  const queuedSet = recording ? [toListenerRecording(recording), ...related.map(toListenerRecording)] : [];
  const startStudyAudio = () => {
    if (!validId) return;
    if (queuedSet[0]) { playForStudy(queuedSet[0], queuedSet); return; }
    const saved = getCachedPublicJson<{recordings?:Recording[]}>('/api/home?summary=1',true)?.recordings?.find(item=>item.id===validId);
    if (saved) { playForStudy(toListenerRecording(saved)); return; }
    const known = activeRecording?.id===validId ? activeRecording : toListenerRecording({
      id: validId, name: 'Recording', title: 'Recording',
      streamUrl: `/api/recordings/${encodeURIComponent(validId)}`,
    });
    playForStudy(known);
  };
  const skipSeconds = recording && typeof recording.shiurStartSeconds === 'number' && recording.shiurStartSeconds > 0 && recording.shiurSkipEnabled !== false ? recording.shiurStartSeconds : null;
  const showSkipButton = skipSeconds !== null && activeRecording?.id !== recording?.id;
  const coverUrl = recording?.coverUrl || recording?.rabbiPhotoUrl;
  const coverImage = coverUrl ? <Image contentFit="cover" source={{ uri: apiUrl(coverUrl) }} style={StyleSheet.absoluteFill} transition={0} /> : <Text style={styles.coverFallback}>SHIUR</Text>;
  const rabbiHref = recording?.rabbiId ? recordingBrowseHref('rabbis', recording.rabbiId) : undefined;
  const portraitHref = Platform.OS === 'web' && recording && recording.rabbiName && coverUrl && coverUrl === recording.rabbiPhotoUrl ? rabbiHref : undefined;
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else if (rabbiHref) router.push(rabbiHref as never);
    else router.push('/' as never);
  };
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.outer}>
    <View style={styles.shell}>
      <PublicHeader />
      <View style={styles.breadcrumbBar} role="navigation" accessibilityLabel="Breadcrumb">
        <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={goBack} style={styles.backBtn}>
          <Text style={styles.backBtnText}>← Back</Text>
        </Pressable>
        <Text style={styles.breadcrumbSep}>|</Text>
        <Link href="/" asChild><Pressable accessibilityRole="link"><Text style={styles.breadcrumbLink}>Home</Text></Pressable></Link>
        {recording?.rabbiName && rabbiHref && (
          <>
            <Text style={styles.breadcrumbSep}>›</Text>
            <Link href={rabbiHref as never} asChild><Pressable accessibilityRole="link"><Text style={styles.breadcrumbLink}>{recording.rabbiName}</Text></Pressable></Link>
          </>
        )}
        <Text style={styles.breadcrumbSep}>›</Text>
        <Text style={styles.breadcrumbCurrent} numberOfLines={1}>{title}</Text>
      </View>
    </View>
    <View style={styles.container}>
    {recording ? <>{portraitHref ? <Link href={portraitHref as never} asChild><Pressable accessibilityRole="link" accessibilityLabel={`Browse shiurim by ${recording.rabbiName}`} style={styles.cover}>{coverImage}</Pressable></Link> : <View style={styles.cover}>{coverImage}</View>}<Text style={styles.eyebrow}>RECORDING</Text><Text style={styles.title}>{title}</Text><RecordingTopicLabel recording={recording} style={styles.folderLabel} /><RecordingRabbiLabel recording={recording} style={styles.meta} suffix={recording.durationSeconds && recording.durationSeconds > 0 ? ` · ${formatDuration(recording.durationSeconds)}` : ''} />{recording.hotlineId && <View style={styles.hotline}><Text style={styles.hotlineText}>Hotline ID · {recording.hotlineId}#</Text><Text style={styles.hotlineHint}>From the hotline menu, enter this ID and press #. You can also wait three seconds after the last digit.</Text></View>}{recording.description && <Text style={styles.description}>{recording.description}</Text>}</> : <View style={styles.detailsState}>
      <Text style={styles.eyebrow}>RECORDING</Text>
      <Text style={styles.title}>Recording</Text>
      {!validId || failedId === validId ? <>
        <Text accessibilityLiveRegion="polite" style={styles.description}>{validId ? 'Recording details are temporarily unavailable.' : 'This recording link isn’t valid.'}</Text>
        <View style={styles.stateActions}>
          {Platform.OS === 'web' && validId && slowId === validId && <Pressable accessibilityRole="button" onPress={() => triggerDownload(validId)} style={styles.secondary}><Text style={styles.secondaryText}>↓ Download audio</Text></Pressable>}
          {!!validId && <Pressable accessibilityRole="button" onPress={() => { setFailedId(null); setAttempt(n => n + 1); }} style={styles.secondary}><Text style={styles.secondaryText}>Retry recording details</Text></Pressable>}
          <Link href="/" asChild><Pressable accessibilityRole="link" style={styles.secondary}><Text style={styles.secondaryText}>Back to Shivti</Text></Pressable></Link>
        </View>
      </> : <View accessibilityRole="progressbar" accessibilityLabel="Loading recording details" style={styles.detailLoader}><ActivityIndicator color="#2d6cdf" /><Text style={styles.meta}>Loading recording details…</Text></View>}
    </View>}
    <View style={styles.actions}>{recording && <><Pressable onPress={() => play(toListenerRecording(recording), queuedSet)} style={styles.primary}><Text style={styles.primaryText}>▶  Play recording</Text></Pressable><Pressable onPress={() => toggleFavorite(recording.id)} style={styles.secondary}><Text style={styles.secondaryText}>{isFavorite(recording.id) ? '★ Saved' : '☆ Save'}</Text></Pressable><Pressable onPress={() => addToQueue(toListenerRecording(recording))} style={styles.secondary}><Text style={styles.secondaryText}>＋ Queue</Text></Pressable><Pressable onPress={() => triggerDownload(recording.id)} style={styles.secondary}><Text style={styles.secondaryText}>↓ Download</Text></Pressable></>}
      {Platform.OS === 'web' && validId && (recording || !validId.startsWith('torahanytime-')) && <ShiurStudy key={validId} recordingId={validId} title={title} rabbi={recording?.rabbiName || undefined} rabbiHref={recordingBrowseHref('rabbis', recording?.rabbiId)} startOpen={study === 'transcript'} onPlay={startStudyAudio} />}
    </View>{recording && showSkipButton && <Pressable accessibilityLabel={`Skip to shiur at ${Math.floor(skipSeconds / 60)}:${String(Math.floor(skipSeconds % 60)).padStart(2, '0')}`} onPress={() => { if (activeRecording?.id === recording.id) { seekTo(skipSeconds); if (!isPlaying) resumePlayback(); } else { play(toListenerRecording(recording), queuedSet, skipSeconds); } }} style={styles.skipButton}><Text style={styles.skipButtonText}>{`Skip to Shiur · ${Math.floor(skipSeconds / 60)}:${String(Math.floor(skipSeconds % 60)).padStart(2, '0')}`}</Text></Pressable>}{related.length > 0 && <><Text style={styles.heading}>Related recordings</Text>{related.map((item) => Platform.OS === 'web' ? <View key={item.id} style={styles.related}><Link href={`/recordings/${encodeURIComponent(item.id)}` as never} asChild><Pressable accessibilityRole="link"><Text style={styles.relatedTitle}>{normalizeRecordingTitle(item.title)}</Text></Pressable></Link><RecordingTopicLabel recording={item} style={styles.folderLabel} /><RecordingRabbiLabel recording={item} style={styles.relatedMeta} suffix={item.durationSeconds && item.durationSeconds > 0 ? ` · ${formatDuration(item.durationSeconds)}` : ''} /></View> : <Pressable key={item.id} onPress={() => router.push(`/recordings/${item.id}` as never)} style={styles.related}>  <Text style={styles.relatedTitle}>{normalizeRecordingTitle(item.title)}</Text><Text style={styles.folderLabel}>{recordingFolderLabel(item)}</Text><Text style={styles.relatedMeta}>{item.rabbiName || 'Shivti'}{item.durationSeconds && item.durationSeconds > 0 ? ` · ${formatDuration(item.durationSeconds)}` : ''}</Text></Pressable>)}</>}
    </View>
    <View style={styles.shell}><ContributorFooter /></View>
  </ScrollView></SafeAreaView>;}
  function formatDuration(seconds: number) { return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`; }
  const styles = StyleSheet.create({
    outer: { paddingBottom: 230 },
    shell: { alignSelf: 'center', maxWidth: 1320, paddingHorizontal: 24, width: '100%' },
    breadcrumbBar: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 18 },
    backBtn: { paddingVertical: 6, paddingRight: 6 },
    backBtnText: { color: design.colors.accentInk, fontSize: 14, fontWeight: '700' },
    breadcrumbLink: { color: design.colors.accentInk, fontSize: 13, fontWeight: '600', paddingVertical: 4 },
    breadcrumbSep: { color: design.colors.muted, fontSize: 13 },
    breadcrumbCurrent: { color: design.colors.ink, fontSize: 13, fontWeight: '700', flexShrink: 1 },
    hotline: { marginTop: 16, padding: 14, borderRadius: 12, backgroundColor: design.colors.tint, borderColor: design.colors.border, borderWidth: 1 }, hotlineText: { color: design.colors.accentInk, fontWeight: '700', fontSize: 14 }, hotlineHint: { color: design.colors.muted, fontSize: 12, marginTop: 4, lineHeight: 18 }, safe: { backgroundColor: design.colors.canvas, flex: 1 }, detailsState: { paddingVertical: 14 }, detailLoader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 18 }, stateActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }, container: { alignSelf: 'center', maxWidth: 880, padding: 24, paddingTop: 28, width: '100%' }, cover: { alignSelf: 'center', backgroundColor: design.colors.tint, borderRadius: 26, height: 280, marginBottom: 24, maxWidth: 360, overflow: 'hidden', width: '100%' }, coverFallback: { color: design.colors.accent, fontSize: 28, fontWeight: '800', textAlign: 'center', marginTop: 100 }, eyebrow: { color: design.colors.accent, fontSize: 10, fontWeight: '800' , letterSpacing: 1.5 }, title: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 36, fontWeight: '400', letterSpacing: -0.8, lineHeight: 45, marginTop: 12, textAlign: 'left' }, folderLabel: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700', marginTop: 4, textAlign: 'left' }, meta: { color: design.colors.accent, marginTop: 8, textAlign: 'left' }, date: { color: design.colors.muted, fontSize: 13, marginTop: 6 }, description: { color: design.colors.muted, fontSize: 15, lineHeight: 23, marginTop: 22, textAlign: 'left' }, actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 26 }, primary: { backgroundColor: design.colors.accent, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 14 }, primaryText: { color: design.colors.surface, fontWeight: '800' }, secondary: { borderColor: design.colors.border, borderRadius: 10, borderWidth: 1, backgroundColor: design.colors.surface, paddingHorizontal: 15, paddingVertical: 12 }, secondaryText: { color: design.colors.ink, fontWeight: '700' }, skipButton: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, marginTop: 18, paddingHorizontal: 16, paddingVertical: 10 }, skipButtonText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '800', letterSpacing: 0.2 }, heading: { color: design.colors.ink, fontSize: 20, fontWeight: '800', marginTop: 34 }, related: { borderBottomColor: design.colors.border, borderBottomWidth: 1, paddingVertical: 14 }, relatedTitle: { color: design.colors.ink, fontWeight: '700', textAlign: 'left' }, relatedMeta: { color: design.colors.muted, fontSize: 12, marginTop: 4, textAlign: 'left' }
  });
