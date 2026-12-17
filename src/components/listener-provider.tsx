import type { AudioSource, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { usePathname, useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { usePlatformAudioPlayer, warmAudioSource, type PlatformAudioPlayer } from '@/lib/audio-player';
import { readStored, readStoredSync, listenerStorageKeys, writeStored } from '@/lib/listener-storage';

export type ListenerRecording = {
  id: string;
  title: string;
  speaker: string;
  rabbiId?: string | null;
  category: string;
  source: AudioSource;
  coverUrl: string | null;
  coverAsset: number;
  date?: string;
  recordedDateLabel?: string | null;
  description?: string;
  durationSeconds?: number | null;
  autoStartSeconds?: number;
  shiurStartSeconds?: number | null;
  shiurStartSource?: 'automatic' | 'manual' | null;
  shiurStartConfidence?: number | null;
  shiurSkipEnabled?: boolean;
};
export const PLAYBACK_RATES = [1, 1.25, 1.5, 2];
export function normalizePlaybackRate(rate: unknown) {
  const numericRate = Number(rate);
  return PLAYBACK_RATES.includes(numericRate) ? numericRate : 1;
}
export function getShiurSkipSeconds(recording: Partial<ListenerRecording> | null | undefined) {
  if (!recording || recording.shiurSkipEnabled === false) return null;
  const seconds = Number(recording.shiurStartSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds;
}

type Playlist = { id: string; name: string; recordingIds: string[] };
export type RepeatMode = 'off' | 'all' | 'one';

export type ListenerActions = {
  toggleFavorite: (id: string) => void;
  play: (recording: ListenerRecording, queue?: ListenerRecording[], startAtSeconds?: number) => void;
  playAll: (recordings: ListenerRecording[], shuffle?: boolean) => void;
  next: () => void;
  previous: () => void;
  toggleShuffle: () => void;
  savePosition: () => void;
  createPlaylist: (name: string) => void;
  renamePlaylist: (id: string, name: string) => void;
  deletePlaylist: (id: string) => void;
  addToPlaylist: (playlistId: string, recordingId: string) => void;
  removeFromPlaylist: (playlistId: string, recordingId: string) => void;
  reorderPlaylist: (playlistId: string, recordingIds: string[]) => void;
  openFullPlayer: () => void;
  seekTo: (seconds: number) => void;
  seekBy: (seconds: number) => void;
  resumeFromSavedPosition: () => void;
  setSleepTimer: (minutes: number | null) => void;
  addToQueue: (recording: ListenerRecording) => void;
  removeFromQueue: (id: string) => void;
  clearQueue: () => void;
  setPlaybackRate: (rate: number) => void;
  setRepeatMode: (mode: RepeatMode) => void;
  pausePlayback: () => void;
  resumePlayback: () => void;
};

export type ListenerPlaybackState = {
  activeRecording: ListenerRecording | null;
  queue: ListenerRecording[];
  queueIds: Set<string>;
  isPlaying: boolean;
};

export type ListenerLibraryState = {
  favorites: string[];
  favoriteSet: Set<string>;
  isFavorite: (id: string) => boolean;
  positions: Record<string, number>;
  playlists: Playlist[];
  recent: string[];
  playbackRate: number;
  playbackRateError: string | null;
  sleepTimer: { minutes: number; endsAt: number } | null;
  repeatMode: RepeatMode;
  shuffle: boolean;
};

export type ListenerStatusState = {
  player: PlatformAudioPlayer;
  status: ReturnType<typeof useAudioPlayerStatus>;
};

type ListenerContextValue = ListenerActions & ListenerPlaybackState & ListenerLibraryState & ListenerStatusState;

const noop = () => {};
const bootstrapPlayer = {
  play: noop,
  pause: noop,
  seekTo: noop as unknown as (seconds: number) => Promise<void>,
  replace: noop as unknown as (source: AudioSource, options?: { autoplay?: boolean; initialPosition?: number }) => void,
  setPlaybackRate: noop as unknown as (rate: number) => void,
} as PlatformAudioPlayer;
const bootstrapStatus = {
  didJustFinish: false,
  currentTime: 0,
  duration: 0,
  playing: false,
  isLoaded: false,
} as ReturnType<typeof useAudioPlayerStatus>;
const bootstrapActions: ListenerActions = {
  toggleFavorite: noop,
  play: noop,
  playAll: noop,
  next: noop,
  previous: noop,
  toggleShuffle: noop,
  savePosition: noop,
  createPlaylist: noop,
  renamePlaylist: noop,
  deletePlaylist: noop,
  addToPlaylist: noop,
  removeFromPlaylist: noop,
  reorderPlaylist: noop,
  openFullPlayer: noop,
  seekTo: noop,
  seekBy: noop,
  resumeFromSavedPosition: noop,
  setSleepTimer: noop,
  addToQueue: noop,
  removeFromQueue: noop,
  clearQueue: noop,
  setPlaybackRate: noop,
  setRepeatMode: noop,
  pausePlayback: noop,
  resumePlayback: noop,
};
const bootstrapPlayback: ListenerPlaybackState = {
  activeRecording: null,
  queue: [],
  queueIds: new Set(),
  isPlaying: false,
};
const bootstrapLibrary: ListenerLibraryState = {
  favorites: [],
  favoriteSet: new Set(),
  isFavorite: () => false,
  positions: {},
  playlists: [],
  recent: [],
  playbackRate: 1,
  playbackRateError: null,
  sleepTimer: null,
  repeatMode: 'off',
  shuffle: false,
};
const bootstrapStatusState: ListenerStatusState = {
  player: bootstrapPlayer,
  status: bootstrapStatus,
};

const ListenerActionsContext = createContext<ListenerActions>(bootstrapActions);
const ListenerPlaybackContext = createContext<ListenerPlaybackState>(bootstrapPlayback);
const ListenerLibraryContext = createContext<ListenerLibraryState>(bootstrapLibrary);
const ListenerStatusContext = createContext<ListenerStatusState>(bootstrapStatusState);

export function ListenerProvider({ children }: { children: ReactNode }) {
  // During Node SSR (static export), window is undefined so avoid mounting native audio hooks.
  const isRuntimeCapable = Platform.OS !== 'web' || typeof window !== 'undefined';
  if (!isRuntimeCapable) {
    return (
      <ListenerActionsContext.Provider value={bootstrapActions}>
        <ListenerPlaybackContext.Provider value={bootstrapPlayback}>
          <ListenerLibraryContext.Provider value={bootstrapLibrary}>
            <ListenerStatusContext.Provider value={bootstrapStatusState}>{children}</ListenerStatusContext.Provider>
          </ListenerLibraryContext.Provider>
        </ListenerPlaybackContext.Provider>
      </ListenerActionsContext.Provider>
    );
  }
  return <ListenerRuntime>{children}</ListenerRuntime>;
}

function ListenerRuntime({ children }: { children: ReactNode }) {
  const { player, status } = usePlatformAudioPlayer();
  const router = useRouter();
  const pathname = usePathname();
  const [activeRecording, setActiveRecording] = useState<ListenerRecording | null>(null);
  const [queue, setQueue] = useState<ListenerRecording[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [positions, setPositions] = useState<Record<string, number>>({});
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [playbackRateError, setPlaybackRateError] = useState<string | null>(null);
  const [sleepTimer, setSleepTimerState] = useState<{ minutes: number; endsAt: number } | null>(null);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [shuffle, setShuffle] = useState(false);

  const hydrated = useRef(false);
  const restorePending = useRef<string | null>(null);
  const startPending = useRef<{ id: string; seconds: number } | null>(null);
  const playbackRequest = useRef(0);
  const lastRecentId = useRef<string | null>(null);
  const wasPlaying = useRef(false);
  const lastSavedRecordingId = useRef<string | null>(null);
  const lastSavedAt = useRef(0);

  const stateRef = useRef({
    activeRecording,
    queue,
    positions,
    playbackRate,
    repeatMode,
    shuffle,
    currentTime: status.currentTime,
    duration: status.duration,
    playing: status.playing,
    pathname,
  });
  stateRef.current = {
    activeRecording,
    queue,
    positions,
    playbackRate,
    repeatMode,
    shuffle,
    currentTime: status.currentTime,
    duration: status.duration,
    playing: status.playing,
    pathname,
  };

  const savePosition = useCallback(() => {
    const { activeRecording: recording, currentTime, duration } = stateRef.current;
    if (!recording || !Number.isFinite(currentTime) || currentTime <= 0 || (Number.isFinite(duration) && duration > 0 && currentTime >= duration)) return;
    setPositions((current) => {
      if (Math.abs((current[recording.id] ?? -1) - currentTime) < 0.5) return current;
      return { ...current, [recording.id]: currentTime };
    });
  }, []);

  const applyPlaybackRate = useCallback((rate: number) => {
    const nextRate = normalizePlaybackRate(rate);
    try {
      player.setPlaybackRate(nextRate, 'high');
      if (Number.isFinite(player.playbackRate) && Math.abs(player.playbackRate - nextRate) > 0.01) {
        throw new Error('Audio engine rejected the selected playback speed');
      }
      setPlaybackRateError(null);
      return true;
    } catch {
      setPlaybackRateError(`Playback speed ${nextRate.toFixed(1)}x is unavailable on this device.`);
      setPlaybackRateState(1);
      return false;
    }
  }, [player]);

  useEffect(() => {
    if (Platform.OS === 'web') {
      setFavorites(readStoredSync(listenerStorageKeys.favorites, [] as string[]));
      setPositions(readStoredSync(listenerStorageKeys.positions, {} as Record<string, number>));
      setPlaylists(readStoredSync(listenerStorageKeys.playlists, [] as Playlist[]));
      setRecent(readStoredSync(listenerStorageKeys.recent, [] as string[]));
      setPlaybackRateState(normalizePlaybackRate(readStoredSync(listenerStorageKeys.playbackRate, 1)));
      hydrated.current = true;
      return;
    }
    Promise.all([
      readStored(listenerStorageKeys.favorites, [] as string[]),
      readStored(listenerStorageKeys.positions, {} as Record<string, number>),
      readStored(listenerStorageKeys.playlists, [] as Playlist[]),
      readStored(listenerStorageKeys.recent, [] as string[]),
      readStored(listenerStorageKeys.playbackRate, 1),
    ]).then(([storedFavorites, storedPositions, storedPlaylists, storedRecent, storedRate]) => {
      setFavorites(storedFavorites);
      setPositions(storedPositions);
      setPlaylists(storedPlaylists);
      setRecent(storedRecent);
      setPlaybackRateState(normalizePlaybackRate(storedRate));
      hydrated.current = true;
    });
  }, []);

  useEffect(() => { if (hydrated.current) void writeStored(listenerStorageKeys.favorites, favorites); }, [favorites]);
  useEffect(() => { if (hydrated.current) void writeStored(listenerStorageKeys.positions, positions); }, [positions]);
  useEffect(() => { if (hydrated.current) void writeStored(listenerStorageKeys.playlists, playlists); }, [playlists]);
  useEffect(() => { if (hydrated.current) void writeStored(listenerStorageKeys.recent, recent); }, [recent]);
  useEffect(() => { if (hydrated.current) void writeStored(listenerStorageKeys.playbackRate, playbackRate); }, [playbackRate]);
  useEffect(() => { applyPlaybackRate(playbackRate); }, [applyPlaybackRate, playbackRate]);
  useEffect(() => {
    if (activeRecording && (Platform.OS !== 'web' || playbackRate !== 1)) applyPlaybackRate(playbackRate);
  }, [activeRecording, applyPlaybackRate, playbackRate, status.duration]);

  const play = useCallback((recording: ListenerRecording, nextQueue?: ListenerRecording[], startAtSeconds?: number) => {
    const s = stateRef.current;
    if (s.activeRecording?.id === recording.id) {
      if (startAtSeconds !== undefined) {
        player.seekTo(startAtSeconds);
        if (!s.playing) player.play();
        return;
      }
      if (s.playing) { savePosition(); player.pause(); } else player.play();
      return;
    }
    savePosition();
    const resolvedQueue = nextQueue && nextQueue.length ? nextQueue : (s.queue.length ? s.queue : [recording]);
    setActiveRecording(recording);
    setQueue(nextQueue ? (nextQueue.length ? nextQueue : [recording]) : resolvedQueue);
    playbackRequest.current += 1;
    const automaticStart = recording.autoStartSeconds ?? 0;
    const saved = s.positions[recording.id];
    const knownDuration = Number(recording.durationSeconds);
    const canResume = Number.isFinite(saved) && saved > 5 && (!Number.isFinite(knownDuration) || knownDuration <= 0 || saved < knownDuration - 5);
    const initialPosition = startAtSeconds ?? (canResume ? saved : automaticStart);
    if (Platform.OS === 'web') {
      restorePending.current = null;
      startPending.current = null;
      player.replace(recording.source, { autoplay: true, initialPosition });
      return;
    }
    restorePending.current = startAtSeconds === undefined && automaticStart === 0 ? recording.id : null;
    startPending.current = initialPosition > 0 ? { id: recording.id, seconds: initialPosition } : null;
    player.replace(recording.source);
    applyPlaybackRate(s.playbackRate);
    if (!startPending.current) player.play();
  }, [applyPlaybackRate, player, savePosition]);

  const next = useCallback(() => {
    const s = stateRef.current;
    if (!s.activeRecording || !s.queue.length) return;
    if (s.shuffle) {
      const alternatives = s.queue.filter((item) => item.id !== s.activeRecording!.id);
      const randomRecording = alternatives[Math.floor(Math.random() * alternatives.length)];
      if (randomRecording) { play(randomRecording, s.queue); return; }
    }
    const index = s.queue.findIndex((item) => item.id === s.activeRecording!.id);
    const nextRecording = s.queue[index + 1];
    if (nextRecording) play(nextRecording, s.queue);
    else if (s.repeatMode === 'all') play(s.queue[0], s.queue);
    else player.pause();
  }, [play, player]);

  useEffect(() => {
    if (status.didJustFinish) {
      if (activeRecording && (repeatMode === 'one' || (repeatMode === 'all' && queue.length === 1))) {
        const start = Math.min(activeRecording.autoStartSeconds ?? 0, Math.max(0, status.duration - 1));
        const request = playbackRequest.current;
        const restart = () => { if (playbackRequest.current === request) player.play(); };
        void player.seekTo(start).then(restart, restart);
        return;
      }
      if (activeRecording) setPositions((current) => { const nextPositions = { ...current }; delete nextPositions[activeRecording.id]; return nextPositions; });
      next();
    }
  }, [status.didJustFinish]);

  useEffect(() => {
    if (!activeRecording) return;
    if (lastSavedRecordingId.current !== activeRecording.id) {
      lastSavedRecordingId.current = activeRecording.id;
      lastSavedAt.current = status.currentTime;
      return;
    }
    if (Math.abs(status.currentTime - lastSavedAt.current) >= 5) {
      lastSavedAt.current = status.currentTime;
      savePosition();
    }
  }, [activeRecording, savePosition, status.currentTime]);

  useEffect(() => {
    if (!sleepTimer) return;
    const timer = setTimeout(() => {
      const { activeRecording: recording, currentTime, duration, positions: currentPositions } = stateRef.current;
      if (recording && Number.isFinite(currentTime) && currentTime > 0 && (!duration || currentTime < duration)) {
        const nextPositions = { ...currentPositions, [recording.id]: currentTime };
        setPositions(nextPositions);
        void writeStored(listenerStorageKeys.positions, nextPositions);
      }
      player.pause();
      setSleepTimerState(null);
    }, Math.max(0, sleepTimer.endsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [player, sleepTimer]);

  useEffect(() => {
    if (!status.playing) lastRecentId.current = null;
    if (activeRecording && status.playing && lastRecentId.current !== activeRecording.id) {
      lastRecentId.current = activeRecording.id;
      setRecent((current) => [activeRecording.id, ...current.filter((id) => id !== activeRecording.id)].slice(0, 30));
    }
  }, [activeRecording, status.playing]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !activeRecording || queue.length < 2) return;
    const index = queue.findIndex((item) => item.id === activeRecording.id);
    const nextItem = queue[index + 1] ?? (repeatMode === 'all' ? queue[0] : null);
    if (!nextItem || nextItem.id === activeRecording.id) return;
    const timer = setTimeout(() => {
      warmAudioSource(nextItem.source, 'auto');
    }, 350);
    return () => clearTimeout(timer);
  }, [activeRecording, queue, repeatMode]);

  useEffect(() => {
    if (wasPlaying.current && !status.playing) savePosition();
    wasPlaying.current = status.playing;
  }, [savePosition, status.playing]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') savePosition();
    });
    return () => {
      savePosition();
      subscription.remove();
    };
  }, [savePosition]);

  useEffect(() => {
    if (activeRecording && restorePending.current === activeRecording.id && status.duration > 0) {
      const position = Number(positions[activeRecording.id]);
      if (Number.isFinite(position) && position > 5 && position < status.duration - 5) player.seekTo(position);
      restorePending.current = null;
    }
  }, [activeRecording, player, positions, status.duration]);

  useEffect(() => {
    const pending = startPending.current;
    if (!pending || activeRecording?.id !== pending.id || !status.isLoaded || status.duration <= 0) return;
    const request = playbackRequest.current;
    const resume = () => { if (playbackRequest.current === request) player.play(); };
    startPending.current = null;
    void player.seekTo(Math.min(pending.seconds, Math.max(0, status.duration - 1))).then(resume, resume);
  }, [activeRecording, player, status.duration, status.isLoaded]);

  const actions = useMemo<ListenerActions>(() => ({
    play,
    playAll: (recordings, shouldShuffle = stateRef.current.shuffle) => {
      const nextQueue = [...recordings];
      if (shouldShuffle) nextQueue.sort(() => Math.random() - 0.5);
      if (nextQueue[0]) { setShuffle(shouldShuffle); play(nextQueue[0], nextQueue); }
    },
    next,
    previous: () => {
      const s = stateRef.current;
      if (!s.activeRecording || !s.queue.length) return;
      if (s.currentTime > (s.activeRecording.autoStartSeconds ?? 0) + 5) {
        player.seekTo(s.activeRecording.autoStartSeconds ?? 0);
        return;
      }
      const index = s.queue.findIndex((item) => item.id === s.activeRecording!.id);
      const previousRecording = s.queue[index - 1];
      if (previousRecording) play(previousRecording, s.queue);
    },
    toggleShuffle: () => setShuffle((value) => !value),
    savePosition,
    seekTo: (seconds) => player.seekTo(seconds),
    seekBy: (seconds) => {
      if (!Number.isFinite(seconds)) return;
      const s = stateRef.current;
      const current = Number(s.currentTime);
      const duration = Number(s.duration);
      const upperBound = Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
      const target = Math.max(0, Math.min(upperBound, (Number.isFinite(current) ? current : 0) + seconds));
      player.seekTo(target);
    },
    resumeFromSavedPosition: () => {
      const s = stateRef.current;
      if (!s.activeRecording) return;
      const saved = Number(s.positions[s.activeRecording.id]);
      if (!Number.isFinite(saved) || saved <= 5) return;
      const duration = Number(s.duration);
      if (!Number.isFinite(duration) || duration <= 0) {
        startPending.current = { id: s.activeRecording.id, seconds: saved };
        player.pause();
        return;
      }
      const target = Math.min(saved, Math.max(0, duration - 1));
      player.seekTo(target);
      player.play();
    },
    setSleepTimer: (minutes) => {
      if (minutes === null) { setSleepTimerState(null); return; }
      if (![15, 30, 60].includes(minutes)) return;
      setSleepTimerState({ minutes, endsAt: Date.now() + minutes * 60_000 });
    },
    toggleFavorite: (id) => setFavorites((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]),
    createPlaylist: (name) => { const cleanName = name.trim(); if (cleanName) setPlaylists((current) => [...current, { id: `playlist_${Date.now()}`, name: cleanName, recordingIds: [] }]); },
    renamePlaylist: (id, name) => setPlaylists((current) => current.map((playlist) => playlist.id === id ? { ...playlist, name: name.trim() || playlist.name } : playlist)),
    deletePlaylist: (id) => setPlaylists((current) => current.filter((playlist) => playlist.id !== id)),
    addToPlaylist: (playlistId, recordingId) => setPlaylists((current) => current.map((playlist) => playlist.id === playlistId && !playlist.recordingIds.includes(recordingId) ? { ...playlist, recordingIds: [...playlist.recordingIds, recordingId] } : playlist)),
    removeFromPlaylist: (playlistId, recordingId) => setPlaylists((current) => current.map((playlist) => playlist.id === playlistId ? { ...playlist, recordingIds: playlist.recordingIds.filter((id) => id !== recordingId) } : playlist)),
    reorderPlaylist: (playlistId, recordingIds) => setPlaylists((current) => current.map((playlist) => playlist.id === playlistId ? { ...playlist, recordingIds } : playlist)),
    addToQueue: (recording) => setQueue((current) => current.some((item) => item.id === recording.id) ? current : [...current, recording]),
    removeFromQueue: (id) => setQueue((current) => current.filter((item) => item.id !== id)),
    clearQueue: () => setQueue(stateRef.current.activeRecording ? [stateRef.current.activeRecording] : []),
    setPlaybackRate: (rate) => {
      const nextRate = normalizePlaybackRate(rate);
      setPlaybackRateState(nextRate);
      applyPlaybackRate(nextRate);
    },
    setRepeatMode,
    openFullPlayer: () => {
      const s = stateRef.current;
      if (s.activeRecording && s.pathname !== '/player') router.push('/player' as never);
    },
    pausePlayback: () => player.pause(),
    resumePlayback: () => player.play(),
  }), [applyPlaybackRate, next, play, player, router, savePosition]);

  const queueIds = useMemo(() => new Set(queue.map((q) => q.id)), [queue]);
  const playbackValue = useMemo<ListenerPlaybackState>(() => ({
    activeRecording,
    queue,
    queueIds,
    isPlaying: status.playing,
  }), [activeRecording, queue, queueIds, status.playing]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const isFavorite = useCallback((id: string) => favoriteSet.has(id), [favoriteSet]);
  const libraryValue = useMemo<ListenerLibraryState>(() => ({
    favorites,
    favoriteSet,
    isFavorite,
    positions,
    playlists,
    recent,
    playbackRate,
    playbackRateError,
    sleepTimer,
    repeatMode,
    shuffle,
  }), [favorites, favoriteSet, isFavorite, positions, playlists, recent, playbackRate, playbackRateError, sleepTimer, repeatMode, shuffle]);

  const statusValue = useMemo<ListenerStatusState>(() => ({ player, status }), [player, status]);

  return (
    <ListenerActionsContext.Provider value={actions}>
      <ListenerPlaybackContext.Provider value={playbackValue}>
        <ListenerLibraryContext.Provider value={libraryValue}>
          <ListenerStatusContext.Provider value={statusValue}>{children}</ListenerStatusContext.Provider>
        </ListenerLibraryContext.Provider>
      </ListenerPlaybackContext.Provider>
    </ListenerActionsContext.Provider>
  );
}

export function useListenerActions() {
  return useContext(ListenerActionsContext);
}

export function useListenerPlayback() {
  return useContext(ListenerPlaybackContext);
}

export function useListenerLibrary() {
  return useContext(ListenerLibraryContext);
}

export function useListenerStatus() {
  return useContext(ListenerStatusContext);
}

export function useListener(): ListenerContextValue {
  const actions = useContext(ListenerActionsContext);
  const playback = useContext(ListenerPlaybackContext);
  const library = useContext(ListenerLibraryContext);
  const statusState = useContext(ListenerStatusContext);
  return useMemo(() => ({
    ...actions,
    ...playback,
    ...library,
    ...statusState,
  }), [actions, playback, library, statusState]);
}
