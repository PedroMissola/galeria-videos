import { getAccessToken, markTokenExpired } from './auth';
import type { DriveFolder, DriveVideo } from '../types';

async function authed(path: string, init: RequestInit = {}) {
  const token = getAccessToken();
  if (!token) {
    markTokenExpired('Sessão expirada ou não conectada ao Google Drive.');
    throw new Error('Sessão expirada ou não conectada ao Google Drive.');
  }

  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  if (res.status === 401) {
    markTokenExpired('Sessão rejeitada pelo servidor (Token expirado ou inválido).');
  }

  return res;
}

export interface CachedSnapshot {
  rootFolder: DriveFolder | null;
  subfolders: DriveFolder[];
  videos: DriveVideo[];
  lastSyncTime: number | null;
}

export interface CatalogStats {
  total: number;
  totalBytes: number;
  totalSizeFormatted: string;
  totalSeconds: number;
  totalDurationFormatted: string;
  categories: {
    ultrawide: number;
    uhd_4k: number;
    qhd: number;
    fhd: number;
    hd: number;
    vertical: number;
  };
}

export interface DuplicateGroup {
  canonical: DriveVideo;
  duplicates: DriveVideo[];
  wastedBytes: number;
  normName: string;
}

export const api = {
  async loadCache(): Promise<CachedSnapshot | null> {
    const res = await authed('/api/cache');
    if (!res.ok) return null;
    return res.json();
  },

  async saveCache(snapshot: {
    rootFolder: DriveFolder | null;
    subfolders: DriveFolder[];
    videos: DriveVideo[];
  }): Promise<void> {
    const res = await authed('/api/cache', {
      method: 'POST',
      body: JSON.stringify(snapshot),
    });
    if (!res.ok) throw new Error('Falha ao salvar cache no servidor.');
  },

  async scanDrive(
    rootFolderId: string,
    maxRetries = 3,
    initialDelayMs = 1500,
  ): Promise<{
    ok: boolean;
    videoCount: number;
    folderCount: number;
    durationMs: number;
  }> {
    let attempt = 0;
    let delay = initialDelayMs;

    while (true) {
      try {
        const res = await authed('/api/scan', {
          method: 'POST',
          body: JSON.stringify({ rootFolderId }),
        });

        if (res.ok) {
          return await res.json();
        }

        const status = res.status;
        const isRetryable = status === 408 || status === 429 || status >= 500;

        if (!isRetryable || attempt >= maxRetries) {
          const err = await res.json().catch(() => ({ error: 'Falha na varredura' }));
          throw new Error(err.error || `Falha na sincronização com o servidor (Status ${status})`);
        }
      } catch (err: any) {
        if (attempt >= maxRetries) {
          throw err;
        }
      }

      attempt++;
      console.info(
        `[api/scan] Tentativa ${attempt}/${maxRetries} falhou. Aguardando ${delay}ms para retry com backoff exponencial...`,
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= 2; // Exponential backoff: 1.5s, 3s, 6s
    }
  },

  async getFavorites(): Promise<string[]> {
    const res = await authed('/api/favorites');
    if (!res.ok) return [];
    const data = await res.json();
    return data.videoIds ?? [];
  },

  async setFavorites(videoIds: string[]): Promise<void> {
    await authed('/api/favorites', {
      method: 'PUT',
      body: JSON.stringify({ videoIds }),
    });
  },

  async importFavorites(videoIds: string[]): Promise<{ imported: number; total: number }> {
    const res = await authed('/api/favorites/import', {
      method: 'POST',
      body: JSON.stringify({ videoIds }),
    });
    if (!res.ok) throw new Error('Falha ao importar favoritos');
    return res.json();
  },

  async getPreferences(): Promise<{ itemsPerPage: number; density: string } | null> {
    const res = await authed('/api/preferences');
    if (!res.ok) return null;
    return res.json();
  },

  async setPreferences(prefs: { itemsPerPage: number; density: string }): Promise<void> {
    await authed('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    });
  },

  async getPlaylist(): Promise<DriveVideo[]> {
    const res = await authed('/api/playlist');
    if (!res.ok) return [];
    const data = await res.json();
    return data.videos ?? [];
  },

  async setPlaylist(videoIds: string[]): Promise<void> {
    await authed('/api/playlist', {
      method: 'PUT',
      body: JSON.stringify({ videoIds }),
    });
  },

  async exportPlaylistM3u8(): Promise<Blob> {
    const res = await authed('/api/playlist/export', { method: 'POST' });
    if (!res.ok) throw new Error('Falha ao exportar playlist');
    return res.blob();
  },

  async getStats(): Promise<CatalogStats | null> {
    const res = await authed('/api/stats');
    if (!res.ok) return null;
    return res.json();
  },

  async searchVideos(query: string, limit = 20): Promise<DriveVideo[]> {
    const res = await authed(`/api/search?q=${encodeURIComponent(query)}&limit=${limit}`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.videos ?? [];
  },

  async getDownloadToken(fileId: string): Promise<{ url: string; expiresAt: number }> {
    const res = await authed('/api/download-token', {
      method: 'POST',
      body: JSON.stringify({ fileId }),
    });
    if (!res.ok) throw new Error('Falha ao gerar link temporário de download');
    return res.json();
  },

  async getDuplicates(): Promise<DuplicateGroup[]> {
    const res = await authed('/api/duplicates');
    if (!res.ok) return [];
    const data = await res.json();
    return data.groups ?? [];
  },

  async getTimeline(): Promise<{ date: string; count: number }[]> {
    const res = await authed('/api/timeline');
    if (!res.ok) return [];
    const data = await res.json();
    return data.timeline ?? [];
  },

  async getSimilarVideos(videoId: string): Promise<DriveVideo[]> {
    const res = await authed(`/api/videos/${encodeURIComponent(videoId)}/similar`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.similar ?? [];
  },

  async getLiveChannel(): Promise<string> {
    const res = await authed('/api/live/channel');
    if (!res.ok) throw new Error('Falha ao obter canal de transmissão');
    const data = await res.json();
    return data.channel;
  },

  async createLiveChannel(): Promise<string> {
    const res = await authed('/api/live/channel', { method: 'POST' });
    if (!res.ok) throw new Error('Falha ao criar novo canal de transmissão');
    const data = await res.json();
    return data.channel;
  },

  async pushLiveState(
    channel: string,
    state: {
      videoId: string | null;
      currentTime: number;
      isPlaying: boolean;
      isMuted: boolean;
      volume: number;
      isLooping: boolean;
      videoConfig?: any;
    },
  ): Promise<void> {
    await authed(`/api/live/${encodeURIComponent(channel)}/state`, {
      method: 'POST',
      body: JSON.stringify(state),
    });
  },

  async getLiveState(channel: string): Promise<any> {
    const res = await fetch(`/api/live/${encodeURIComponent(channel)}`);
    if (!res.ok) return null;
    return res.json();
  },

  async getPipelineSchedulerStatus(): Promise<any> {
    const res = await authed('/api/pipeline/scheduler');
    if (!res.ok) return null;
    return res.json();
  },

  async triggerPipelineEnhancement(): Promise<any> {
    const res = await authed('/api/pipeline/scheduler/run-now', { method: 'POST' });
    if (!res.ok) throw new Error('Falha ao disparar aprimoramento');
    return res.json();
  },
};