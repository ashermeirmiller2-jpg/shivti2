import { triggerDownload } from '@/lib/download-recording';
import { RecordingRabbiLabel } from '@/components/recording-browse-metadata';
import { publicDesign as design } from '@/constants/public-design';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCallback } from 'react';

import { getShiurSkipSeconds, useListener } from '@/components/listener-provider';
import { RangeSlider } from '@/components/slider';
import { SeekBar } from '@/components/seek-bar';
import { SleepTimerControls } from '@/components/sleep-timer-controls';
import { normalizeRecordingTitle } from '@/lib/recording-title';

const neutralCover = require('@/assets/shiur-covers/fallback.png');

function format(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}


export default function FullPlayer() {
  const router = useRouter();
  const {
    activeRecording,
    status,
    positions,
    player,
    next,
    previous,
    shuffle,
    toggleShuffle,
    queue,
    play,
    seekTo,
    seekBy,
    repeatMode,
    setRepeatMode,
    playbackRate,
    playbackRateError,
    setPlaybackRate,
    isFavorite,
    toggleFavorite,
    removeFromQueue,
    clearQueue,
    addToQueue,
    savePosition,
    resumeFromSavedPosition,
  } = useListener();
  useFocusEffect(useCallback(() => () => savePosition(), [savePosition]));
  if (!activeRecording) return <SafeAreaView style={styles.safe}><Text style={styles.empty}>Nothing is playing.</Text></SafeAreaView>;

  const shiurSkipSeconds = getShiurSkipSeconds(activeRecording);
  const showSkipToShiur = shiurSkipSeconds !== null && status.currentTime < shiurSkipSeconds - 1 && (status.duration <= 0 || status.duration > shiurSkipSeconds);
  const savedPosition = Number(positions[activeRecording.id]);
  const canContinue = Number.isFinite(savedPosition) && savedPosition > status.currentTime + 5 && savedPosition > 5 && (status.duration <= 0 || savedPosition < status.duration - 5);
  const upNext = queue.filter((recording) => recording.id !== activeRecording.id);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.container}>
        <Pressable accessibilityLabel="Close player" onPress={() => router.back()}>
          <Text style={styles.close}>‹ Back</Text>
        </Pressable>

        <View style={styles.cover}>
          {activeRecording.coverUrl ? <Image contentFit="cover" source={{ uri: activeRecording.coverUrl }} style={StyleSheet.absoluteFill} /> : <Image source={neutralCover} style={styles.mark} />}
        </View>

        <Text style={styles.title}>{normalizeRecordingTitle(activeRecording.title)}</Text>
        <RecordingRabbiLabel recording={{ rabbiId: activeRecording.rabbiId, rabbiName: activeRecording.speaker }} style={styles.speaker} suffix={activeRecording.durationSeconds && activeRecording.durationSeconds > 0 ? ` · ${format(activeRecording.durationSeconds)}` : ''} />

        <SeekBar currentTime={status.currentTime} duration={status.duration} onSeek={(seconds) => void seekTo(seconds)} style={styles.track} />

        <View style={styles.times}>
          <Text style={styles.timeText}>{format(status.currentTime)}</Text>
          <Text style={styles.timeText}>{format(status.duration)}</Text>
        </View>
        <View style={styles.seekControls}>
          {[-30, -15, 15, 30].map((seconds) => <Pressable key={seconds} accessibilityLabel={`${seconds < 0 ? 'Rewind' : 'Forward'} ${Math.abs(seconds)} seconds`} onPress={() => seekBy(seconds)} style={styles.seekControl}><Text style={styles.seekControlText}>{seconds < 0 ? '↶' : '↷'} {Math.abs(seconds)}s</Text></Pressable>)}
        </View>
        {canContinue && <Pressable accessibilityLabel={`Continue where you left off at ${format(savedPosition)}`} onPress={resumeFromSavedPosition} style={styles.resumeButton}><Text style={styles.resumeText}>Continue where you left off · {format(savedPosition)}</Text></Pressable>}
        <SleepTimerControls />

        {showSkipToShiur && (
          <Pressable accessibilityLabel={`Skip to shiur at ${format(shiurSkipSeconds)}`} onPress={() => { seekTo(shiurSkipSeconds); if (!status.playing) player.play(); }} style={styles.skipButton}>
            <Text style={styles.skipButtonText}>{`Skip to Shiur · ${format(shiurSkipSeconds)}`}</Text>
          </Pressable>
        )}

        <View style={styles.controls}>
          <Pressable accessibilityLabel="Previous" onPress={previous} style={styles.controlButton}><Text style={styles.controlIcon}>⏮</Text></Pressable>
          <Pressable accessibilityLabel={status.playing ? 'Pause' : 'Play'} onPress={() => (status.playing ? player.pause() : player.play())} style={styles.main}>
            <Text style={styles.mainText}>{status.playing ? '⏸' : '▶'}</Text>
          </Pressable>
          <Pressable accessibilityLabel="Next" onPress={next} style={styles.controlButton}><Text style={styles.controlIcon}>⏭</Text></Pressable>
        </View>

        <View style={styles.actions}>
          <Pressable onPress={() => toggleFavorite(activeRecording.id)} style={styles.actionChip}><Text style={styles.action}>{isFavorite(activeRecording.id) ? '★ Saved' : '☆ Save'}</Text></Pressable>
          <Pressable onPress={() => addToQueue(activeRecording)} style={styles.actionChip}><Text style={styles.action}>＋ Queue</Text></Pressable>
          <Pressable onPress={() => triggerDownload(activeRecording.id)} style={styles.actionChip}><Text style={styles.action}>↓ Download</Text></Pressable>
          <Pressable onPress={toggleShuffle} style={styles.actionChip}><Text style={styles.action}>{shuffle ? '↝ Shuffle on' : '↝ Shuffle'}</Text></Pressable>
          <Pressable onPress={() => setRepeatMode(repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off')} style={styles.actionChip}><Text style={styles.action}>↻ {repeatMode === 'off' ? 'Repeat' : `Repeat ${repeatMode}`}</Text></Pressable>
        </View>

        <View style={styles.rateRow}>
          <RangeSlider
            value={playbackRate}
            min={0.5}
            max={2}
            step={0.1}
            onChange={setPlaybackRate}
            formatter={(nextRate) => `${nextRate.toFixed(1)}x`}
            label="Speed"
            showValue
            trackStyle={styles.rateTrack}
            fillStyle={styles.rateFill}
            thumbStyle={styles.rateThumb}
            labelStyle={styles.queueTitle}
            valueStyle={styles.rateValue}
          />
        </View>
        {playbackRateError ? <Text style={styles.rateError}>{playbackRateError}</Text> : null}

        <View style={styles.queueHeader}>
          <Text style={styles.queueTitle}>Now Playing</Text>
          <Pressable onPress={clearQueue}><Text style={styles.action}>Clear queue</Text></Pressable>
        </View>

        <View key={activeRecording.id} style={styles.queueItemActive}>
          <View style={styles.queueCopy}>
            <Text style={styles.queueText}>{normalizeRecordingTitle(activeRecording.title)}</Text>
            <Text style={styles.queueSpeaker}>{activeRecording.speaker}</Text>
          </View>
        </View>

        <Text style={styles.queueTitle}>Up Next</Text>
        {upNext.length ? upNext.map((recording) => (
          <View key={recording.id} style={styles.queueItem}>
            <Pressable onPress={() => play(recording, queue)} style={styles.queueCopy}>
              <Text style={styles.queueText}>{normalizeRecordingTitle(recording.title)}</Text>
              <RecordingRabbiLabel recording={{ rabbiId: recording.rabbiId, rabbiName: recording.speaker }} style={styles.queueSpeaker} suffix={recording.durationSeconds && recording.durationSeconds > 0 ? ` · ${format(recording.durationSeconds)}` : ''} />
            </Pressable>
            <Pressable accessibilityLabel={`Remove ${recording.title} from queue`} onPress={() => removeFromQueue(recording.id)}>
              <Text style={styles.action}>×</Text>
            </Pressable>
          </View>
        )) : <Text style={styles.emptyText}>No queued recordings.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: design.colors.canvas, flex: 1 },
  container: { alignItems: 'center', alignSelf: 'center', maxWidth: 680, padding: 24, paddingTop: 36, paddingBottom: 230, width: '100%' },
  close: { alignSelf: 'flex-start', color: design.colors.accentInk, fontWeight: '700', marginBottom: 24 },
  cover: { alignItems: 'center', aspectRatio: 1, backgroundColor: design.colors.tint, borderRadius: 28, justifyContent: 'center', maxWidth: 360, overflow: 'hidden', width: '100%' },
  mark: { height: 80, resizeMode: 'contain', width: 80 },
  title: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 32, fontWeight: '400', lineHeight: 40, letterSpacing: -0.7, marginTop: 28, textAlign: 'center', width: '100%' },
  speaker: { color: design.colors.accent, fontSize: 14, marginTop: 7 },
  track: { backgroundColor: design.colors.border, borderRadius: 999, height: 10, marginTop: 30, overflow: 'hidden', width: '100%' },
  fill: { backgroundColor: design.colors.accent, height: 10 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, width: '100%' },
  timeText: { color: design.colors.muted, fontSize: 12 },
  seekControls: { flexDirection: 'row', gap: 8, justifyContent: 'center', marginTop: 12 },
  seekControl: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, minHeight: 38, paddingHorizontal: 11, paddingVertical: 9 },
  seekControlText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '800' },
  resumeButton: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, marginTop: 14, paddingHorizontal: 14, paddingVertical: 9 },
  resumeText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '800', textAlign: 'center' },
  controls: { alignItems: 'center', flexDirection: 'row', gap: 20, marginTop: 25 },
  controlButton: { alignItems: 'center', backgroundColor: design.colors.tint, borderRadius: 999, height: 42, justifyContent: 'center', width: 42 },
  controlIcon: { color: design.colors.accentInk, fontSize: 18, fontWeight: '700' },
  main: { alignItems: 'center', backgroundColor: design.colors.accent, borderRadius: 999, height: 68, justifyContent: 'center', width: 68 },
  mainText: { color: design.colors.surface, fontSize: 20, fontWeight: '800' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 24 },
  actionChip: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  action: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  skipButton: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, marginTop: 18, paddingHorizontal: 16, paddingVertical: 10 },
  skipButtonText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '800', letterSpacing: 0.2 },
  rateRow: { alignSelf: 'stretch', marginTop: 25 },
  rateError: { alignSelf: 'stretch', color: '#8f2d2d', fontSize: 12, marginTop: 8 },
  rateTrack: { backgroundColor: design.colors.border, borderRadius: 999, height: 18 },
  rateFill: { backgroundColor: design.colors.accent, borderRadius: 999 },
  rateThumb: { backgroundColor: design.colors.surface, borderColor: design.colors.accent, borderWidth: 3 },
  rateValue: { color: design.colors.accent, fontSize: 12, fontWeight: '800' },
  queueHeader: { alignSelf: 'stretch', alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 30 },
  queueTitle: { color: design.colors.ink, fontSize: 20, fontWeight: '800', marginTop: 10 },
  queueItemActive: { alignItems: 'center', alignSelf: 'stretch', backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 16, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 12, padding: 12 },
  queueItem: { alignItems: 'center', alignSelf: 'stretch', borderBottomColor: design.colors.border, borderBottomWidth: 1, flexDirection: 'row', gap: 10, paddingVertical: 12 },
  queueCopy: { flex: 1 },
  queueText: { color: design.colors.ink, fontSize: 13, fontWeight: '700' },
  queueSpeaker: { color: design.colors.muted, fontSize: 11, marginTop: 4 },
  emptyText: { color: design.colors.muted, marginTop: 12, textAlign: 'center' },
  empty: { color: design.colors.muted, margin: 30 },
});

