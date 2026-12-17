import { useAudioPlayer, useAudioPlayerStatus, type AudioSource } from 'expo-audio';

export type PlatformAudioPlayer = ReturnType<typeof useAudioPlayer> & {
  replace: (source: AudioSource, options?: { autoplay?: boolean; initialPosition?: number }) => void;
};

export function warmAudioSource(_source: AudioSource, _preload: 'metadata' | 'auto' = 'auto') {
  // Native platforms stream directly via expo-audio.
}

export function warmAudioBatch(
  _sources: AudioSource[],
  _options?: { decodeLimit?: number; headLimit?: number },
) {
  // Native platforms stream directly via expo-audio.
}

export function registerAudioWarmElement(_element: unknown, _source: AudioSource) {
  return () => {};
}

export function usePlatformAudioPlayer() {
  const player = useAudioPlayer(null) as PlatformAudioPlayer;
  const status = useAudioPlayerStatus(player);
  return { player, status };
}
