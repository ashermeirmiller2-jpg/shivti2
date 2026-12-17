import { triggerDownload } from '@/lib/download-recording';
import { RecordingRabbiLabel } from '@/components/recording-browse-metadata';
import { publicDesign as design } from '@/constants/public-design';
import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, Text, View, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useMemo, useState } from 'react';

import { normalizeRecordingTitle } from '@/lib/recording-title';
import { getShiurSkipSeconds, useListener } from '@/components/listener-provider';
import { SeekBar } from '@/components/seek-bar';
import { SleepTimerControls } from '@/components/sleep-timer-controls';
import { PublicIcon } from '@/components/public-icon';

const neutralCover = require('@/assets/shiur-covers/fallback.png');

function formatTime(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0:00';
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}


export function MiniPlayer() {
  const {
    activeRecording,
    status,
    positions,
    openFullPlayer,
    player,
    queue,
    next,
    previous,
    toggleFavorite,
    isFavorite,
    addToQueue,
    removeFromQueue,
    clearQueue,
    shuffle,
    toggleShuffle,
    repeatMode,
    setRepeatMode,
    playbackRate,
    setPlaybackRate,
    play,
    seekBy,
    resumeFromSavedPosition,
  } = useListener();
  const [dismissed,setDismissed]=useState<string|null>(null);
  useEffect(()=>{if(status.playing)setDismissed(null)},[status.playing,activeRecording?.id]);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [hydrated, setHydrated] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dockHeight, setDockHeight] = useState(164);

  useEffect(() => {
    if (!expanded || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [expanded]);
  const [volume, setVolume] = useState(1);

  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (Number.isFinite(player.volume)) setVolume(player.volume);
  }, [player]);
  const cycleVolume = () => {
    const levels = [0, 0.25, 0.5, 0.75, 1];
    const currentIndex = levels.reduce((closest, level, index) => Math.abs(level - volume) < Math.abs(levels[closest] - volume) ? index : closest, 0);
    const next = levels[(currentIndex + 1) % levels.length];
    setVolume(next);
    player.volume = next;
  };
  const upNext = useMemo(() => queue.filter((item) => item.id !== activeRecording?.id), [activeRecording?.id, queue]);
  if (!activeRecording || dismissed===activeRecording.id) return null;

  const isDesktop = hydrated && Platform.OS === 'web' && width >= 980;
  const shiurSkipSeconds = getShiurSkipSeconds(activeRecording);
  const showSkipToShiur = shiurSkipSeconds !== null && status.currentTime < shiurSkipSeconds - 1 && (status.duration <= 0 || status.duration > shiurSkipSeconds);
  const savedPosition = Number(positions[activeRecording.id]);
  const canContinue = Number.isFinite(savedPosition) && savedPosition > status.currentTime + 5 && savedPosition > 5 && (status.duration <= 0 || savedPosition < status.duration - 5);
  const openPanel = () => {
    if (Platform.OS === 'web' && isDesktop) {
      setExpanded(true);
      return;
    }
    openFullPlayer();
  };

  const isMobileWeb = hydrated && Platform.OS === 'web' && width < 768;
  const dockBottom = isMobileWeb ? 74 : 16;

  return (
    <>
      <View onLayout={(event) => setDockHeight(event.nativeEvent.layout.height)} testID="listening-dock" style={[styles.container, Platform.OS === 'web' && (styles.fixedWeb as any), { bottom: dockBottom, paddingBottom: Math.max(10, insets.bottom) }]}>
        <View style={styles.topRow}>
          <Pressable accessibilityRole="button" onPress={openPanel} style={styles.identity}>
            <View style={styles.art}>
              {activeRecording.coverUrl ? <Image source={{ uri: activeRecording.coverUrl }} style={StyleSheet.absoluteFill} /> : <Image source={neutralCover} style={styles.mark} />}
            </View>
            <View style={styles.copy}>
              <Text style={styles.dockEyebrow}>SHIVTI · {status.playing ? 'LISTENING' : 'PAUSED'}</Text>
              <Text style={styles.title} numberOfLines={1}>{normalizeRecordingTitle(activeRecording.title)}</Text>
              <RecordingRabbiLabel recording={{ rabbiId: activeRecording.rabbiId, rabbiName: activeRecording.speaker }} style={styles.speaker} numberOfLines={1} />
            </View>
          </Pressable>
          <View style={styles.rightControls}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close player and pause audio" onPress={()=>{player.pause();setExpanded(false);setDismissed(activeRecording.id)}} style={styles.closeButton}><Text style={styles.closeText}>×</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={status.playing ? 'Pause' : 'Play'} onPress={() => (status.playing ? player.pause() : player.play())} style={styles.play}>
              <PublicIcon name={status.playing ? 'pause' : 'play'} color="#fff" size={22} filled={!status.playing} />
            </Pressable>
            {isDesktop && (
              <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded((current) => !current)} style={styles.expand}>
                <Text style={styles.expandText}>{expanded ? 'Close' : 'Now Playing'}</Text>
              </Pressable>
            )}
          </View>
        </View>
        <SeekBar currentTime={status.currentTime} duration={status.duration} onSeek={(seconds) => void player.seekTo(seconds)} style={styles.progress} />
        <View style={styles.dockTimes}><Text style={styles.dockTime}>{formatTime(status.currentTime)}</Text><Text style={styles.dockTime}>{formatTime(status.duration)}</Text></View>
        <View style={styles.secondaryControls}>
          <View style={styles.seekControls}>
            {[-30, -15, 15, 30].map((seconds) => <Pressable accessibilityRole="button" key={seconds} accessibilityLabel={`${seconds < 0 ? 'Rewind' : 'Forward'} ${Math.abs(seconds)} seconds`} onPress={() => seekBy(seconds)} style={styles.seekControl}><Text style={styles.seekControlText}>{seconds < 0 ? '↶' : '↷'} {Math.abs(seconds)}s</Text></Pressable>)}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Volume ${Math.round(volume * 100)} percent. Press to change volume.`} onPress={cycleVolume} style={styles.compactVolume}><Text style={styles.compactVolumeIcon}>{volume === 0 ? '🔇' : '🔊'}</Text><Text style={styles.compactVolumeText}>{Math.round(volume * 100)}%</Text></Pressable>
          <View style={styles.speedOptions}>
            <Text style={styles.compactVolumeLabel}>Speed</Text>
            {[1, 1.25, 1.5, 2].map((rate) => <Pressable accessibilityRole="button" key={rate} accessibilityLabel={`Playback speed ${rate}x`} onPress={() => setPlaybackRate(rate)} style={[styles.speedOption, styles.compactSpeedOption, playbackRate === rate && styles.speedOptionActive]}><Text style={[styles.speedOptionText, styles.compactSpeedText, playbackRate === rate && styles.speedOptionTextActive]}>{rate}x</Text></Pressable>)}
          </View>
          {canContinue && <Pressable accessibilityRole="button" accessibilityLabel={`Continue where you left off at ${formatTime(savedPosition)}`} onPress={resumeFromSavedPosition} style={styles.resumeButton}><Text style={styles.resumeText}>Continue · {formatTime(savedPosition)}</Text></Pressable>}
        </View>
      </View>

      {isDesktop && expanded && (
        <View pointerEvents="box-none" style={[styles.panelAnchor, Platform.OS === 'web' && (styles.panelFixedWeb as any), { bottom: dockHeight + dockBottom + 16 }]}>
          <ScrollView testID="now-playing-panel" style={[styles.panel, { maxHeight: Math.max(240, height - dockHeight - dockBottom - 40) }]} contentContainerStyle={styles.panelContent} showsVerticalScrollIndicator>
            <View style={styles.panelHeader}>
              <View><Text style={styles.panelEyebrow}>YOUR LISTENING SPACE</Text><Text style={styles.panelTitle}>Now Playing</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Close Now Playing" onPress={() => setExpanded(false)} style={styles.closeButton}>
                <Text style={styles.closeText}>×</Text>
              </Pressable>
            </View>

            <View style={styles.panelArtWrap}>
              {activeRecording.coverUrl ? <Image source={{ uri: activeRecording.coverUrl }} style={styles.panelArt} /> : <Image source={neutralCover} style={styles.panelLogo} />}
            </View>

            <Text style={styles.panelRecordingTitle}>{normalizeRecordingTitle(activeRecording.title)}</Text>
            <RecordingRabbiLabel recording={{ rabbiId: activeRecording.rabbiId, rabbiName: activeRecording.speaker }} style={styles.panelSpeaker} suffix={activeRecording.durationSeconds && activeRecording.durationSeconds > 0 ? ` · ${formatTime(activeRecording.durationSeconds)}` : ''} onNavigate={() => setExpanded(false)} />

            <SeekBar currentTime={status.currentTime} duration={status.duration} onSeek={(seconds) => void player.seekTo(seconds)} style={styles.seekBar} />

            <View style={styles.timesRow}>
              <Text style={styles.timeText}>{formatTime(status.currentTime)}</Text>
              <Text style={styles.timeText}>{formatTime(status.duration)}</Text>
            </View>

            {showSkipToShiur && (
              <Pressable accessibilityRole="button" accessibilityLabel={`Skip to shiur at ${formatTime(shiurSkipSeconds)}`} onPress={() => { player.seekTo(shiurSkipSeconds); if (!status.playing) player.play(); }} style={styles.skipButton}>
                <Text style={styles.skipButtonText}>{`Skip to Shiur · ${formatTime(shiurSkipSeconds)}`}</Text>
              </Pressable>
            )}

            <View style={styles.panelControls}>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous recording" onPress={previous} style={styles.controlButton}><PublicIcon name="previous" /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={status.playing ? 'Pause' : 'Play'} onPress={() => (status.playing ? player.pause() : player.play())} style={styles.primaryControl}><PublicIcon name={status.playing ? 'pause' : 'play'} color="#fff" size={26} filled={!status.playing} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Next recording" onPress={next} style={styles.controlButton}><PublicIcon name="next" /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={shuffle ? 'Disable shuffle' : 'Enable shuffle'} onPress={toggleShuffle} style={[styles.controlButton, shuffle && styles.controlButtonActive]}><Text style={styles.controlButtonText}>⇄</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={repeatMode === 'off' ? 'Enable repeat' : 'Disable repeat'} onPress={() => setRepeatMode(repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off')} style={[styles.controlButton, repeatMode !== 'off' && styles.controlButtonActive]}><Text style={styles.controlButtonText}>↻</Text></Pressable>
            </View>
            {canContinue && <Pressable accessibilityRole="button" accessibilityLabel={`Continue where you left off at ${formatTime(savedPosition)}`} onPress={resumeFromSavedPosition} style={styles.resumeButton}><Text style={styles.resumeText}>Continue where you left off · {formatTime(savedPosition)}</Text></Pressable>}
            <View style={styles.panelSleep}><Text style={styles.rateLabel}>Sleep</Text><SleepTimerControls compact /></View>

            <View style={styles.panelActionGrid}>
              <Pressable accessibilityRole="button" onPress={() => toggleFavorite(activeRecording.id)} style={styles.actionChip}>
                <Text style={styles.actionChipText}>{isFavorite(activeRecording.id) ? '★ Saved' : '☆ Save'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => triggerDownload(activeRecording.id)} style={styles.actionChip}>
                <Text style={styles.actionChipText}>↓ Download</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => addToQueue(activeRecording)} style={styles.actionChip}>
                <Text style={styles.actionChipText}>＋ Queue</Text>
              </Pressable>
            </View>

            <View style={styles.rateRow}>
              <Text style={styles.rateLabel}>Speed</Text>
              <View style={styles.speedOptions}>{[1, 1.25, 1.5, 2].map((rate) => <Pressable accessibilityRole="button" key={rate} onPress={() => setPlaybackRate(rate)} style={[styles.speedOption, playbackRate === rate && styles.speedOptionActive]}><Text style={[styles.speedOptionText, playbackRate === rate && styles.speedOptionTextActive]}>{rate}x</Text></Pressable>)}</View>
            </View>

            <View style={styles.queueSectionHeader}>
              <Text style={styles.queueSectionTitle}>Up Next</Text>
              {queue.length > 1 && <Pressable accessibilityRole="button" onPress={clearQueue}><Text style={styles.clearQueueText}>Clear</Text></Pressable>}
            </View>

            {upNext.length ? (
              <ScrollView style={styles.queueList} showsVerticalScrollIndicator={false}>
                {upNext.map((recording) => (
                  <View key={recording.id} style={styles.queueItem}>
                    <Pressable accessibilityRole="button" onPress={() => play(recording, queue)} style={styles.queueInfo}>
                      <Text style={styles.queueTitle}>{normalizeRecordingTitle(recording.title)}</Text>
                      <RecordingRabbiLabel recording={{ rabbiId: recording.rabbiId, rabbiName: recording.speaker }} style={styles.queueSpeaker} numberOfLines={1} />
                    </Pressable>
                    <Pressable accessibilityRole="button" onPress={() => removeFromQueue(recording.id)} style={styles.queueRemove}><Text style={styles.queueRemoveText}>×</Text></Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : (
              <Text style={styles.emptyText}>No queued recordings.</Text>
            )}
          </ScrollView>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fixedWeb: { position: 'fixed' as any, left: 0, right: 0, marginLeft: 'auto' as any, marginRight: 'auto' as any },
  panelFixedWeb: { position: 'fixed' as any },
  dockEyebrow: { color: '#b8dcd4', fontSize: 9, fontWeight: '700', letterSpacing: 1.8, marginBottom: 4 },
  panelEyebrow: { color: design.colors.accentInk, fontSize: 9, fontWeight: '700', letterSpacing: 1.7 },
  dockTimes: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 5 },
  dockTime: { color: design.colors.onNavy, fontSize: 10, fontVariant: ['tabular-nums'] },
  container: { backgroundColor: '#102b45', borderColor: '#3b5668', borderRadius: 26, borderWidth: 1, alignSelf: 'center', bottom: 16, alignItems: 'stretch', paddingHorizontal: 20, paddingTop: 14, position: 'absolute', maxWidth: 1180, width: '96%', zIndex: 24, shadowColor: '#071c30', shadowOffset: { width: 0, height: 14 }, shadowOpacity: 0.28, shadowRadius: 32 },
  topRow: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 46, width: '100%' },
  identity: { alignItems: 'center', flex: 1, flexDirection: 'row' },
  art: { alignItems: 'center', backgroundColor: design.colors.tint, borderRadius: 14, height: 52, justifyContent: 'center', overflow: 'hidden', width: 52 },
  mark: { height: 30, resizeMode: 'contain', width: 30 },
  copy: { flex: 1, minWidth: 0, marginLeft: 14 },
  title: { color: '#f5f8ff', fontSize: 13, fontWeight: '700', textAlign: 'left' },
  speaker: { color: design.colors.onNavy, fontSize: 11, marginTop: 3, textAlign: 'left' },
  rightControls: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  play: { alignItems: 'center', backgroundColor: design.colors.accent, borderColor: '#49b4af', borderWidth: 1, borderRadius: 999, height: 48, justifyContent: 'center', width: 48 },
  playText: { color: design.colors.surface, fontWeight: '800' },
  expand: { backgroundColor: design.colors.navyRaised, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  expandText: { color: design.colors.onNavy, fontSize: 11, fontWeight: '700' },
  progress: { backgroundColor: '#345065', borderRadius: 999, height: 6, marginTop: 12, width: '100%' },
  fill: { backgroundColor: design.colors.accent, height: 3 },
  secondaryControls: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center', paddingBottom: 2, paddingTop: 8, width: '100%' },
  seekControls: { alignItems: 'center', flexDirection: 'row', gap: 5, justifyContent: 'center' },
  seekControl: { backgroundColor: design.colors.navyRaised, borderColor: design.colors.navyRaised, borderRadius: 999, borderWidth: 1, minHeight: 30, paddingHorizontal: 8, paddingVertical: 6 },
  seekControlText: { color: design.colors.onNavy, fontSize: 11, fontWeight: '800' },
  compactVolume: { alignItems: 'center', backgroundColor: design.colors.navyRaised, borderColor: design.colors.navyRaised, borderRadius: 999, borderWidth: 1, flexDirection: 'row', gap: 5, minHeight: 30, paddingHorizontal: 9, paddingVertical: 5 },
  compactVolumeIcon: { fontSize: 13 },
  compactVolumeText: { color: design.colors.onNavy, fontSize: 11, fontWeight: '800' },
  resumeButton: { alignSelf: 'center', backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, marginTop: 10, paddingHorizontal: 11, paddingVertical: 7 },
  resumeText: { color: design.colors.accentInk, fontSize: 11, fontWeight: '800' },
  panelAnchor: { position: 'absolute', right: 24, bottom: 196, zIndex: 30 },
  panel: { backgroundColor: '#fcfdfc', borderColor: '#cfddd9', borderRadius: 30, borderWidth: 1, width: 376, shadowColor: '#102b45', shadowOffset: { width: 0, height: 18 }, shadowOpacity: 0.2, shadowRadius: 40 },
  panelContent: { padding: 24 },
  panelHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 22 },
  panelTitle: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 27, fontWeight: '400', marginTop: 5 },
  closeButton: { alignItems: 'center', justifyContent: 'center', backgroundColor: design.colors.tint, borderRadius: 999, width: 44, height: 44 },
  closeText: { color: design.colors.accentInk, fontSize: 26 },
  panelArtWrap: { alignItems: 'center', justifyContent: 'center', alignSelf: 'center', backgroundColor: design.colors.tint, borderColor: '#dce9e3', borderWidth: 1, borderRadius: 24, width: 170, height: 170, marginBottom: 18, overflow: 'hidden' },
  panelArt: { height: '100%', width: '100%' },
  panelLogo: { height: 148, resizeMode: 'contain', width: 148 },
  panelRecordingTitle: { color: design.colors.ink, fontSize: 21, fontWeight: '700', lineHeight: 28, letterSpacing: -0.4, textAlign: 'center' },
  panelSpeaker: { color: design.colors.muted, fontSize: 13, lineHeight: 20, marginTop: 7, textAlign: 'center' },
  seekBar: { backgroundColor: design.colors.border, borderRadius: 999, height: 8, marginTop: 24, overflow: 'hidden' },
  seekFill: { backgroundColor: design.colors.accent, height: '100%' },
  timesRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  timeText: { color: design.colors.muted, fontSize: 12 },
  skipButton: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, marginTop: 14, paddingHorizontal: 14, paddingVertical: 8 },
  skipButtonText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '800', letterSpacing: 0.2 },
  panelControls: { alignItems: 'center', flexDirection: 'row', justifyContent: 'center', marginTop: 16, gap: 10 },
  controlButton: { alignItems: 'center', backgroundColor: design.colors.tint, borderRadius: 999, height: 44, justifyContent: 'center', width: 44 },
  controlButtonText: { color: design.colors.accentInk, fontSize: 18, fontWeight: '700' },
  controlButtonActive: { backgroundColor: design.colors.mint, borderColor: design.colors.accent, borderWidth: 1 },
  primaryControl: { alignItems: 'center', backgroundColor: design.colors.accent, borderRadius: 999, height: 64, justifyContent: 'center', width: 64 },
  primaryControlText: { color: design.colors.surface, fontSize: 18, fontWeight: '800' },
  panelActionGrid: { flexDirection: 'row', gap: 8, marginTop: 22 },
  actionChip: { alignItems: 'center', flex: 1, backgroundColor: design.colors.tint, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 13 },
  actionChipText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  rateRow: { alignItems: 'stretch', gap: 10, marginTop: 20, width: '100%' },
  panelSleep: { alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'center', marginTop: 8 },
  rateLabel: { color: design.colors.ink, fontSize: 12, fontWeight: '700' },
  rateValue: { color: design.colors.accent, fontSize: 12, fontWeight: '800' },
  volumeControl: { alignItems: 'center', flexDirection: 'row', flex: 1, gap: 8, minWidth: 150 },
  volumeLabel: { color: design.colors.ink, fontSize: 11, fontWeight: '700' },
  volumeTrack: { backgroundColor: design.colors.border, borderRadius: 999, height: 8, marginTop: 0 },
  volumeFill: { backgroundColor: design.colors.accent, borderRadius: 999 },
  volumeThumb: { backgroundColor: design.colors.surface, borderColor: design.colors.accent, borderWidth: 2, height: 16, marginLeft: -8, top: -4, width: 16 },
  volumeValue: { color: design.colors.accent, fontSize: 10, fontWeight: '700' },
  compactVolumeLabel: { color: design.colors.onNavy, fontSize: 10, fontWeight: '600' },
  compactSpeedOption: { borderColor: '#426176', backgroundColor: design.colors.navyRaised },
  compactSpeedText: { color: design.colors.onNavy },
  speedOptions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  speedOption: { borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, paddingHorizontal: 7, paddingVertical: 5 },
  speedOptionActive: { backgroundColor: design.colors.accent, borderColor: design.colors.accent },
  speedOptionText: { color: design.colors.accentInk, fontSize: 10, fontWeight: '700' },
  speedOptionTextActive: { color: design.colors.surface },
  rateTrack: { backgroundColor: design.colors.border, borderRadius: 999, height: 16 },
  rateFill: { backgroundColor: design.colors.accent, borderRadius: 999 },
  rateThumb: { backgroundColor: design.colors.surface, borderColor: design.colors.accent, borderWidth: 3 },
  queueSectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', borderTopColor: design.colors.border, borderTopWidth: 1, paddingTop: 20, marginTop: 24 },
  queueSectionTitle: { color: design.colors.ink, fontSize: 16, fontWeight: '800' },
  clearQueueText: { color: design.colors.accent, fontSize: 12, fontWeight: '700' },
  queueList: { maxHeight: 180, marginTop: 8 },
  queueItem: { alignItems: 'center', borderBottomColor: design.colors.tint, borderBottomWidth: 1, flexDirection: 'row', paddingVertical: 8 },
  queueInfo: { flex: 1 },
  queueTitle: { color: design.colors.ink, fontSize: 13, fontWeight: '700' },
  queueSpeaker: { color: design.colors.muted, fontSize: 11, marginTop: 2 },
  queueRemove: { alignItems: 'center', justifyContent: 'center', width: 44, height: 44 },
  queueRemoveText: { color: design.colors.accent, fontSize: 18, fontWeight: '700' },
  emptyText: { color: design.colors.muted, fontSize: 12, marginTop: 12 },
});


