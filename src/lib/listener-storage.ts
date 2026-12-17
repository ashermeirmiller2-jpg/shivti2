import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export const listenerStorageKeys = {
  favorites: '@darchei-torah/favorites',
  positions: '@darchei-torah/positions',
  playlists: '@darchei-torah/playlists',
  recent: '@darchei-torah/recent',
  playbackRate: '@darchei-torah/playback-rate',
};

export function readStoredSync<T>(key: string, fallback: T): T {
  try {
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function readStored<T>(key: string, fallback: T): Promise<T> {
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    }
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function writeStored<T>(key: string, value: T) {
  try {
    const raw = JSON.stringify(value);
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem(key, raw);
      return;
    }
    await AsyncStorage.setItem(key, raw);
  } catch {
    // Local preferences should never interrupt playback.
  }
}
