import type { DriveVideo } from '../types';

const LIVE_PLAYLIST_STORAGE_KEY = 'galeria_live_playlist_v1';

/**
 * Salva a playlist atual do Estúdio Live no localStorage para hidratação instantânea.
 */
export function saveNdiPlaylist(playlist: DriveVideo[]): void {
  try {
    localStorage.setItem(LIVE_PLAYLIST_STORAGE_KEY, JSON.stringify(playlist));
  } catch (e) {
    console.warn('Could not save live playlist cache', e);
  }
}

/**
 * Carrega a playlist do Estúdio Live do localStorage.
 */
export function loadNdiPlaylist(): DriveVideo[] {
  try {
    const data = localStorage.getItem(LIVE_PLAYLIST_STORAGE_KEY);
    if (data) {
      return JSON.parse(data);
    }
  } catch (e) {
    console.warn('Could not load live playlist cache', e);
  }
  return [];
}
