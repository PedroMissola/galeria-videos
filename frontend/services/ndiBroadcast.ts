import type { DriveVideo } from '../types';

const LIVE_PLAYLIST_STORAGE_KEY = 'galeria_live_playlist_v1';

function getStorageKey(userId?: string | null): string {
  return userId ? `${LIVE_PLAYLIST_STORAGE_KEY}:${userId}` : LIVE_PLAYLIST_STORAGE_KEY;
}

/**
 * Salva a playlist atual do Estúdio Live no localStorage para hidratação instantânea.
 */
export function saveNdiPlaylist(playlist: DriveVideo[], userId?: string | null): void {
  try {
    localStorage.setItem(getStorageKey(userId), JSON.stringify(playlist));
  } catch (e) {
    console.warn('Could not save live playlist cache', e);
  }
}

/**
 * Carrega a playlist do Estúdio Live do localStorage.
 */
export function loadNdiPlaylist(userId?: string | null): DriveVideo[] {
  try {
    const data = localStorage.getItem(getStorageKey(userId));
    if (data) {
      return JSON.parse(data);
    }
  } catch (e) {
    console.warn('Could not load live playlist cache', e);
  }
  return [];
}

/**
 * Remove todo cache local associado ao usuário ao encerrar sessão (evita vazamento cross-user).
 */
export function clearAllUserLocalCache(): void {
  try {
    localStorage.removeItem(LIVE_PLAYLIST_STORAGE_KEY);
    localStorage.removeItem('live_obs_channel');
    localStorage.removeItem('studio_video_config_v1');
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`${LIVE_PLAYLIST_STORAGE_KEY}:`)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch (e) {
    console.warn('Could not clear local user cache', e);
  }
}
