import type { AudioSource, AudioStatus, PitchCorrectionQuality } from 'expo-audio';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type ReplaceOptions = {
  autoplay?: boolean;
  initialPosition?: number;
};

export type PlatformAudioPlayer = {
  id: string;
  playing: boolean;
  paused: boolean;
  muted: boolean;
  loop: boolean;
  duration: number;
  currentTime: number;
  isLoaded: boolean;
  playbackRate: number;
  volume: number;
  isBuffering: boolean;
  shouldCorrectPitch: boolean;
  play: () => void;
  pause: () => void;
  replace: (source: AudioSource, options?: ReplaceOptions) => void;
  seekTo: (seconds: number) => Promise<void>;
  setPlaybackRate: (rate: number, pitchCorrectionQuality?: PitchCorrectionQuality) => void;
  remove: () => void;
  release: () => void;
};

const MAX_WARM_POOL = 8;
const warmPool = new Map<string, HTMLAudioElement>();
const MAX_WARMED_HEADS = 180;
const MAX_HEAD_CONCURRENCY = 3;
const warmedHeads = new Set<string>();
const pendingHeadQueue: string[] = [];
let activeHeadFetches = 0;

function canonicalUri(raw: string): string {
  if (typeof window === 'undefined' || !window.location?.href) return raw;
  try {
    return new URL(raw, window.location.href).href;
  } catch {
    return raw;
  }
}

function resolveSourceUri(source: AudioSource): string | undefined {
  if (!source) return undefined;
  let raw: string | undefined;
  if (typeof source === 'string') raw = source;
  else if (typeof source === 'object' && !Array.isArray(source)) raw = source.uri ?? undefined;
  return raw ? canonicalUri(raw) : undefined;
}

function safeDuration(duration: number): number {
  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

function resolveChunkHeadUrl(uri: string): string | null {
  try {
    const parsed = new URL(uri, typeof window !== 'undefined' ? window.location.href : 'https://shivti.vercel.app');
    if (parsed.pathname === '/api/stream') {
      const id = parsed.searchParams.get('id');
      if (id) return `${parsed.origin}/api/audio-chunk?id=${encodeURIComponent(id)}&start=0`;
    }
  } catch {
    // Ignore invalid URL.
  }
  return null;
}

function pumpHeadQueue() {
  while (activeHeadFetches < MAX_HEAD_CONCURRENCY && pendingHeadQueue.length > 0) {
    const headUrl = pendingHeadQueue.shift();
    if (!headUrl) continue;
    activeHeadFetches += 1;
    fetch(headUrl, { priority: 'low' } as RequestInit)
      .then((res) => res.arrayBuffer().catch(() => null))
      .catch(() => null)
      .finally(() => {
        activeHeadFetches = Math.max(0, activeHeadFetches - 1);
        pumpHeadQueue();
      });
  }
}

function prefetchAudioHeadUri(uri: string) {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  const headUrl = resolveChunkHeadUrl(uri);
  if (!headUrl || warmedHeads.has(headUrl)) return;
  if (warmedHeads.size >= MAX_WARMED_HEADS) {
    const first = warmedHeads.values().next().value;
    if (first) warmedHeads.delete(first);
  }
  warmedHeads.add(headUrl);
  pendingHeadQueue.push(headUrl);
  pumpHeadQueue();
}

export function warmAudioSource(source: AudioSource, preload: 'metadata' | 'auto' = 'auto') {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
  const uri = resolveSourceUri(source);
  if (!uri) return;
  prefetchAudioHeadUri(uri);
  const existing = warmPool.get(uri);
  if (existing) {
    // Refresh LRU order.
    warmPool.delete(uri);
    warmPool.set(uri, existing);
    if (preload === 'auto' && existing.preload !== 'auto') {
      existing.preload = 'auto';
    }
    return;
  }
  if (warmPool.size >= MAX_WARM_POOL) {
    const oldestKey = warmPool.keys().next().value;
    if (oldestKey) {
      const oldest = warmPool.get(oldestKey);
      warmPool.delete(oldestKey);
      if (oldest) {
        try {
          oldest.pause();
          oldest.removeAttribute('src');
          oldest.load();
        } catch {
          // Ignore cleanup errors.
        }
      }
    }
  }
  try {
    const audio = new Audio();
    audio.preload = preload;
    audio.src = uri;
    audio.load();
    warmPool.set(uri, audio);
  } catch {
    // Ignore prewarm failures in constrained environments.
  }
}

export function warmAudioBatch(
  sources: AudioSource[],
  options?: { decodeLimit?: number; headLimit?: number },
) {
  if (typeof window === 'undefined' || !sources.length) return;
  const decodeLimit = options?.decodeLimit ?? 2;
  const headLimit = options?.headLimit ?? 16;
  const seen = new Set<string>();
  let decoded = 0;
  let headed = 0;
  for (const source of sources) {
    const uri = resolveSourceUri(source);
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    if (decoded < decodeLimit) {
      warmAudioSource(uri, 'metadata');
      decoded += 1;
      headed += 1;
    } else if (headed < headLimit) {
      prefetchAudioHeadUri(uri);
      headed += 1;
    } else {
      break;
    }
  }
}

const observedElements = new WeakMap<Element, string>();
let warmObserver: IntersectionObserver | null = null;

function getWarmObserver(): IntersectionObserver | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return null;
  if (!warmObserver) {
    warmObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const uri = observedElements.get(entry.target);
          warmObserver?.unobserve(entry.target);
          if (uri) {
            prefetchAudioHeadUri(uri);
          }
        }
      },
      { rootMargin: '260px' },
    );
  }
  return warmObserver;
}

export function registerAudioWarmElement(element: unknown, source: AudioSource): () => void {
  if (typeof window === 'undefined' || !element || typeof (element as Element).tagName !== 'string') {
    return () => {};
  }
  const uri = resolveSourceUri(source);
  const observer = getWarmObserver();
  if (!uri || !observer) return () => {};
  const el = element as Element;
  observedElements.set(el, uri);
  observer.observe(el);
  return () => {
    observedElements.delete(el);
    observer.unobserve(el);
  };
}

export function usePlatformAudioPlayer(): { player: PlatformAudioPlayer; status: AudioStatus } {
  const playerId = useMemo(() => `web-${Math.random().toString(36).slice(2, 9)}`, []);
  const mediaRef = useRef<HTMLAudioElement | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const desiredPlayingRef = useRef(false);
  const suppressPauseRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const unmuteOnReadyRef = useRef(false);
  const unmuteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didJustFinishRef = useRef(false);
  const isBufferingRef = useRef(false);
  const errorRef = useRef<string | null>(null);
  const loadedRef = useRef(false);
  const volumeRef = useRef(1);
  const mutedRef = useRef(false);
  const loopRef = useRef(false);
  const rateRef = useRef(1);
  const lastEmitAtRef = useRef(0);
  const playAttemptRef = useRef(0);

  const [status, setStatus] = useState<AudioStatus>(() => ({
    id: playerId,
    isLoaded: false,
    duration: 0,
    currentTime: 0,
    playbackState: '',
    timeControlStatus: 'paused',
    reasonForWaitingToPlay: '',
    playing: false,
    didJustFinish: false,
    isBuffering: false,
    playbackRate: 1,
    shouldCorrectPitch: true,
    mute: false,
    loop: false,
    isLive: false,
    currentOffsetFromLive: null,
    error: null,
  }));

  const emitStatus = useCallback((force = false) => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - lastEmitAtRef.current < 200) return;
    lastEmitAtRef.current = now;
    const media = mediaRef.current;
    const duration = media ? safeDuration(media.duration) : 0;
    const currentTime = media && Number.isFinite(media.currentTime) ? media.currentTime : (pendingSeekRef.current ?? 0);
    const ended = Boolean(media?.ended) || didJustFinishRef.current;
    const playing = !ended && desiredPlayingRef.current;
    setStatus((prev) => {
      if (
        prev.playing === playing &&
        prev.isLoaded === loadedRef.current &&
        prev.didJustFinish === ended &&
        prev.isBuffering === isBufferingRef.current &&
        prev.duration === duration &&
        prev.playbackRate === rateRef.current &&
        prev.mute === mutedRef.current &&
        prev.loop === loopRef.current &&
        prev.error === errorRef.current &&
        Math.abs(prev.currentTime - currentTime) < 0.15
      ) {
        return prev;
      }
      return {
        id: playerId,
        isLoaded: loadedRef.current,
        duration,
        currentTime,
        playbackState: '',
        timeControlStatus: playing ? 'playing' : 'paused',
        reasonForWaitingToPlay: '',
        playing,
        didJustFinish: ended,
        isBuffering: isBufferingRef.current,
        playbackRate: rateRef.current,
        shouldCorrectPitch: true,
        mute: mutedRef.current,
        loop: loopRef.current,
        isLive: media?.duration === Infinity,
        currentOffsetFromLive: null,
        error: errorRef.current,
      };
    });
  }, [playerId]);

  const clearUnmuteTimer = useCallback(() => {
    if (unmuteTimerRef.current) {
      clearTimeout(unmuteTimerRef.current);
      unmuteTimerRef.current = null;
    }
  }, []);

  const restoreMute = useCallback(() => {
    clearUnmuteTimer();
    unmuteOnReadyRef.current = false;
    if (mediaRef.current) {
      mediaRef.current.muted = mutedRef.current;
    }
  }, [clearUnmuteTimer]);

  const attachMediaListeners = useCallback((media: HTMLAudioElement) => {
    cleanupListenersRef.current?.();

    const applyPendingSeek = () => {
      if (pendingSeekRef.current === null || mediaRef.current !== media) return false;
      const dur = safeDuration(media.duration);
      if (media.readyState < 1 && dur <= 0) return false;
      const target = dur > 0 ? Math.min(pendingSeekRef.current, Math.max(0, dur - 1)) : pendingSeekRef.current;
      pendingSeekRef.current = null;
      try {
        media.currentTime = target;
      } catch {
        // Ignore invalid initial seek.
      }
      return true;
    };

    const onLoadedMetadata = () => {
      if (mediaRef.current !== media) return;
      if (media.readyState >= 2) loadedRef.current = true;
      applyPendingSeek();
      emitStatus(true);
    };

    const onLoadedData = () => {
      if (mediaRef.current !== media) return;
      loadedRef.current = true;
      isBufferingRef.current = false;
      applyPendingSeek();
      if (unmuteOnReadyRef.current && pendingSeekRef.current === null) {
        restoreMute();
      }
      emitStatus(true);
    };

    const onCanPlay = () => {
      if (mediaRef.current !== media) return;
      loadedRef.current = true;
      isBufferingRef.current = false;
      if (unmuteOnReadyRef.current && pendingSeekRef.current === null) {
        restoreMute();
      }
      emitStatus(true);
    };

    const onSeeked = () => {
      if (mediaRef.current !== media) return;
      if (unmuteOnReadyRef.current && pendingSeekRef.current === null) {
        restoreMute();
      }
      emitStatus(true);
    };

    const onPlay = () => {
      if (mediaRef.current !== media || suppressPauseRef.current) return;
      didJustFinishRef.current = false;
      emitStatus(true);
    };

    const onPlaying = () => {
      if (mediaRef.current !== media) return;
      loadedRef.current = true;
      isBufferingRef.current = false;
      didJustFinishRef.current = false;
      if (unmuteOnReadyRef.current && pendingSeekRef.current === null) {
        restoreMute();
      }
      emitStatus(true);
    };

    const onPause = () => {
      if (mediaRef.current !== media || suppressPauseRef.current || media.ended) return;
      desiredPlayingRef.current = false;
      emitStatus(true);
    };

    const onWaiting = () => {
      if (mediaRef.current !== media) return;
      isBufferingRef.current = true;
      emitStatus(true);
    };

    const onTimeUpdate = () => {
      if (mediaRef.current !== media) return;
      emitStatus(false);
    };

    const onEnded = () => {
      if (mediaRef.current !== media) return;
      desiredPlayingRef.current = false;
      didJustFinishRef.current = true;
      isBufferingRef.current = false;
      restoreMute();
      emitStatus(true);
    };

    const onError = () => {
      if (mediaRef.current !== media) return;
      try {
        const parsed = new URL(media.currentSrc || media.src, window.location.href);
        if (parsed.pathname === '/api/stream') {
          const id = parsed.searchParams.get('id');
          if (id) {
            const fallbackUrl = `https://darchei-torah.onrender.com/api/recordings/${encodeURIComponent(id)}`;
            if (media.src !== fallbackUrl) {
              const resumeAt = Number.isFinite(media.currentTime) && media.currentTime > 0 ? media.currentTime : null;
              if (resumeAt !== null && pendingSeekRef.current === null) pendingSeekRef.current = resumeAt;
              suppressPauseRef.current = true;
              media.src = fallbackUrl;
              loadedRef.current = false;
              errorRef.current = null;
              suppressPauseRef.current = false;
              if (desiredPlayingRef.current) {
                void media.play().catch(() => {});
              }
              emitStatus(true);
              return;
            }
          }
        }
      } catch {
        // Ignore URL parsing issues.
      }
      desiredPlayingRef.current = false;
      loadedRef.current = false;
      isBufferingRef.current = false;
      restoreMute();
      errorRef.current = media.error ? `Playback error (code ${media.error.code})` : 'Unknown playback error';
      emitStatus(true);
    };

    media.addEventListener('loadedmetadata', onLoadedMetadata);
    media.addEventListener('loadeddata', onLoadedData);
    media.addEventListener('canplay', onCanPlay);
    media.addEventListener('seeked', onSeeked);
    media.addEventListener('play', onPlay);
    media.addEventListener('playing', onPlaying);
    media.addEventListener('pause', onPause);
    media.addEventListener('waiting', onWaiting);
    media.addEventListener('timeupdate', onTimeUpdate);
    media.addEventListener('ended', onEnded);
    media.addEventListener('error', onError);

    cleanupListenersRef.current = () => {
      media.removeEventListener('loadedmetadata', onLoadedMetadata);
      media.removeEventListener('loadeddata', onLoadedData);
      media.removeEventListener('canplay', onCanPlay);
      media.removeEventListener('seeked', onSeeked);
      media.removeEventListener('play', onPlay);
      media.removeEventListener('playing', onPlaying);
      media.removeEventListener('pause', onPause);
      media.removeEventListener('waiting', onWaiting);
      media.removeEventListener('timeupdate', onTimeUpdate);
      media.removeEventListener('ended', onEnded);
      media.removeEventListener('error', onError);
    };
  }, [emitStatus, restoreMute]);

  const startPlayback = useCallback((media: HTMLAudioElement) => {
    const attempt = ++playAttemptRef.current;
    try {
      const promise = media.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch((err: unknown) => {
          if (playAttemptRef.current !== attempt || mediaRef.current !== media) return;
          const name = (err as { name?: string } | null)?.name;
          if (name === 'AbortError') return;
          if (name === 'NotAllowedError') {
            desiredPlayingRef.current = false;
            restoreMute();
            emitStatus(true);
          }
        });
      }
    } catch {
      desiredPlayingRef.current = false;
      restoreMute();
      emitStatus(true);
    }
  }, [emitStatus, restoreMute]);

  const ensureMedia = useCallback(() => {
    if (!mediaRef.current && typeof Audio !== 'undefined') {
      const media = new Audio();
      media.preload = 'auto';
      mediaRef.current = media;
      attachMediaListeners(media);
    }
    return mediaRef.current;
  }, [attachMediaListeners]);

  useEffect(() => {
    return () => {
      clearUnmuteTimer();
      cleanupListenersRef.current?.();
      const media = mediaRef.current;
      if (media) {
        try {
          media.pause();
          media.removeAttribute('src');
          media.load();
        } catch {
          // Ignore unmount cleanup errors.
        }
        mediaRef.current = null;
      }
    };
  }, [clearUnmuteTimer]);

  const player = useMemo<PlatformAudioPlayer>(() => ({
    id: playerId,
    get playing() {
      return desiredPlayingRef.current;
    },
    get paused() {
      return !desiredPlayingRef.current;
    },
    get muted() {
      return mutedRef.current;
    },
    set muted(value: boolean) {
      mutedRef.current = Boolean(value);
      if (mediaRef.current && !unmuteOnReadyRef.current) {
        mediaRef.current.muted = mutedRef.current;
      }
      emitStatus(true);
    },
    get loop() {
      return loopRef.current;
    },
    set loop(value: boolean) {
      loopRef.current = Boolean(value);
      if (mediaRef.current) mediaRef.current.loop = loopRef.current;
      emitStatus(true);
    },
    get duration() {
      return mediaRef.current ? safeDuration(mediaRef.current.duration) : 0;
    },
    get currentTime() {
      const media = mediaRef.current;
      return media && Number.isFinite(media.currentTime) ? media.currentTime : 0;
    },
    get isLoaded() {
      return loadedRef.current;
    },
    get playbackRate() {
      return rateRef.current;
    },
    set playbackRate(value: number) {
      rateRef.current = value;
      if (mediaRef.current) {
        mediaRef.current.playbackRate = value;
        mediaRef.current.preservesPitch = true;
      }
    },
    get volume() {
      return volumeRef.current;
    },
    set volume(value: number) {
      volumeRef.current = value;
      if (mediaRef.current) mediaRef.current.volume = value;
    },
    get isBuffering() {
      return isBufferingRef.current;
    },
    shouldCorrectPitch: true,
    play: () => {
      const media = ensureMedia();
      if (!media) return;
      if (media.error && media.src) {
        try {
          media.load();
        } catch {
          // Ignore reload error.
        }
      }
      desiredPlayingRef.current = true;
      didJustFinishRef.current = false;
      errorRef.current = null;
      emitStatus(true);
      startPlayback(media);
    },
    pause: () => {
      desiredPlayingRef.current = false;
      restoreMute();
      const media = mediaRef.current;
      if (media) media.pause();
      emitStatus(true);
    },
    replace: (source: AudioSource, options?: ReplaceOptions) => {
      const uri = resolveSourceUri(source);
      const autoplay = options?.autoplay ?? desiredPlayingRef.current;
      const initialPos = options?.initialPosition && options.initialPosition > 0 ? options.initialPosition : null;

      suppressPauseRef.current = true;
      clearUnmuteTimer();
      unmuteOnReadyRef.current = false;
      didJustFinishRef.current = false;
      errorRef.current = null;
      isBufferingRef.current = false;

      const prevMedia = mediaRef.current;
      let nextMedia: HTMLAudioElement | undefined;
      if (uri && warmPool.has(uri)) {
        nextMedia = warmPool.get(uri);
        warmPool.delete(uri);
      }
      if (!nextMedia && typeof Audio !== 'undefined') {
        nextMedia = prevMedia || new Audio();
      }
      if (!nextMedia) {
        suppressPauseRef.current = false;
        return;
      }

      if (prevMedia && prevMedia !== nextMedia) {
        cleanupListenersRef.current?.();
        try {
          prevMedia.pause();
          prevMedia.removeAttribute('src');
          prevMedia.load();
        } catch {
          // Ignore old media cleanup.
        }
      }

      mediaRef.current = nextMedia;
      nextMedia.preload = 'auto';
      nextMedia.volume = volumeRef.current;
      nextMedia.loop = loopRef.current;
      nextMedia.playbackRate = rateRef.current;
      nextMedia.preservesPitch = true;

      if (prevMedia === nextMedia) {
        nextMedia.pause();
      }

      if (uri && nextMedia.src !== uri && nextMedia.currentSrc !== uri) {
        nextMedia.src = uri;
        loadedRef.current = false;
      } else {
        loadedRef.current = nextMedia.readyState >= 2;
      }

      attachMediaListeners(nextMedia);

      if (initialPos !== null) {
        if (nextMedia.readyState >= 1) {
          const dur = safeDuration(nextMedia.duration);
          const target = dur > 0 ? Math.min(initialPos, Math.max(0, dur - 1)) : initialPos;
          pendingSeekRef.current = null;
          nextMedia.muted = mutedRef.current;
          try {
            nextMedia.currentTime = target;
          } catch {
            pendingSeekRef.current = initialPos;
          }
        } else {
          pendingSeekRef.current = initialPos;
          if (autoplay && !mutedRef.current) {
            unmuteOnReadyRef.current = true;
            nextMedia.muted = true;
            unmuteTimerRef.current = setTimeout(() => {
              restoreMute();
            }, 1500);
          } else {
            nextMedia.muted = mutedRef.current;
          }
        }
      } else {
        pendingSeekRef.current = null;
        nextMedia.muted = mutedRef.current;
      }

      desiredPlayingRef.current = Boolean(autoplay);
      suppressPauseRef.current = false;
      emitStatus(true);

      if (autoplay) {
        startPlayback(nextMedia);
      }
    },
    seekTo: (seconds: number) => {
      const media = mediaRef.current;
      if (!media || !Number.isFinite(seconds) || seconds < 0) return Promise.resolve();
      const dur = safeDuration(media.duration);
      const target = dur > 0 ? Math.min(seconds, dur) : seconds;
      if (media.readyState >= 1) {
        pendingSeekRef.current = null;
        media.currentTime = target;
        emitStatus(true);
      } else {
        pendingSeekRef.current = target;
      }
      return Promise.resolve();
    },
    setPlaybackRate: (rate: number) => {
      rateRef.current = rate;
      if (mediaRef.current) {
        mediaRef.current.playbackRate = rate;
        mediaRef.current.preservesPitch = true;
      }
      emitStatus(true);
    },
    remove: () => {
      desiredPlayingRef.current = false;
      restoreMute();
      cleanupListenersRef.current?.();
      const media = mediaRef.current;
      if (media) {
        try {
          media.pause();
          media.removeAttribute('src');
          media.load();
        } catch {
          // Ignore cleanup errors.
        }
        mediaRef.current = null;
      }
    },
    release: () => {
      desiredPlayingRef.current = false;
      restoreMute();
      cleanupListenersRef.current?.();
      const media = mediaRef.current;
      if (media) {
        try {
          media.pause();
          media.removeAttribute('src');
          media.load();
        } catch {
          // Ignore cleanup errors.
        }
        mediaRef.current = null;
      }
    },
  }), [attachMediaListeners, clearUnmuteTimer, emitStatus, ensureMedia, playerId, restoreMute, startPlayback]);

  return { player, status };
}
