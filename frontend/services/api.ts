import type { DriveFolder, DriveVideo } from '../types';
import type { VideoGroup, VideoTag } from './tags';

export interface DriveAuthStatus {
  connected: boolean;
  hasDriveScope: boolean;
  hasRefreshToken: boolean;
  expiresAt: number | null;
  needsReconnect: boolean;
}

export class DriveReconnectError extends Error {
  readonly code = 'DRIVE_RECONNECT_REQUIRED';
  constructor(message: string) {
    super(message);
    this.name = 'DriveReconnectError';
  }
}

export interface CatalogQueryParams {
  q?: string;
  format?: string;
  folderId?: string;
  tag?: string | null;
  category?: string;
  color?: string;
  language?: string;
  favorites?: boolean;
  sort?: string;
  groupBy?: 'none' | 'theme' | 'folder' | 'resolution';
  page?: number;
  limit?: number;
  groupPreviewLimit?: number;
}

export interface CatalogQueryResponse {
  mode: 'grid' | 'grouped';
  items: DriveVideo[];
  groups: VideoGroup[];
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalGroups: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
  summary: {
    totalCatalogVideos: number;
    totalCatalogBytes: number;
    totalCatalogSizeFormatted: string;
    filteredCount: number;
    filteredBytes: number;
    filteredSizeFormatted: string;
    favoritesCount: number;
    corruptedCount?: number;
    lastSyncTime: number | null;
    rootFolder: DriveFolder | null;
  };
  facets: {
    formats: Record<string, number>;
    folders: DriveFolder[];
    topTags: VideoTag[];
    categories?: Array<{ category: string; count: number }>;
    colors?: Array<{ color: string; count: number }>;
    languages?: Array<{ language: string; count: number }>;
  };
  catalogVersion?: number;
}

export interface AutocompleteSuggestion {
  id: string;
  type: 'video' | 'tag' | 'folder' | 'format';
  title: string;
  subtitle?: string;
  value: string;
  formatKey?: string;
  folderId?: string;
}

export interface ScanJobInfo {
  id: string;
  user_id: string;
  root_folder_id: string;
  root_folder_name: string;
  mode: 'full' | 'incremental';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  folders_discovered: number;
  videos_processed: number;
  videos_upserted: number;
  videos_deleted: number;
  error_message: string | null;
  started_at: number;
  finished_at: number | null;
}

export interface ScanStatusResponse {
  activeJob: ScanJobInfo | null;
  latestJob: ScanJobInfo | null;
  syncState: {
    root_folder_id: string;
    root_folder_name: string;
    start_page_token?: string | null;
    last_full_sync_at?: number | null;
    last_incremental_sync_at?: number | null;
  } | null;
}

export interface CatalogStats {
  total: number;
  totalBytes: number;
  totalSizeFormatted: string;
  totalSeconds: number;
  totalDurationFormatted: string;
  pipelineFormats?: Record<string, number>;
  topNames?: Array<{ name: string; count: number }>;
  categories: Record<string, number>;
}

export type WorkerPoolName = 'io' | 'cpu' | 'db';
export type BackgroundJobType =
  | 'drive-sync'
  | 'thumb-warm'
  | 'semantic-classify'
  | 'fts-rebuild'
  | 'db-maintenance'
  | 'db-integrity';

export interface DatabaseHealthSnapshot {
  dbSizeMB: number;
  walSizeMB: number;
  pageCount: number;
  pageSize: number;
  freelistCount: number;
  autoVacuumMode: number;
  viewsCount: number;
  triggersCount: number;
  indexesCount: number;
  io: {
    totalReads: number;
    totalWrites: number;
    writeQueueDepth: number;
    activeWrite: boolean;
    busyRetries: number;
    slowQueriesCount: number;
    avgReadMs: number;
    avgWriteMs: number;
    maxWriteMs: number;
    recentSlowQueries: Array<{ label: string; durationMs: number; at: number }>;
  };
  lastIntegrityCheck: {
    ok: boolean;
    at: number;
    durationMs: number;
    details?: Record<string, any> | null;
  } | null;
  lastBackup: {
    file: string | null;
    at: number;
  } | null;
}

export interface BackgroundJobRecord {
  id: string;
  user_id: string | null;
  type: BackgroundJobType | string;
  pool: WorkerPoolName;
  priority: number;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  payload_json?: string | null;
  progress_json?: string | null;
  result_json?: string | null;
  error_message?: string | null;
  attempts: number;
  max_attempts: number;
  created_at: number;
  started_at?: number | null;
  finished_at?: number | null;
  updated_at?: number | null;
}

export interface JobsOverviewResponse {
  pools: {
    io: { limit: number; running: number; paused: boolean };
    cpu: { limit: number; running: number; paused: boolean; workerThreadActive: boolean };
    db: { limit: number; running: number; paused: boolean };
  };
  telemetry: {
    rssMB: number;
    heapUsedMB: number;
    activeMediaStreams: number;
    idleSeconds: number;
    walSizeMB: number;
    driveBackoffRemainingMs: number;
  };
  sse: {
    connectedUsers: number;
    userConnections: number;
    activeLiveChannels: number;
    liveConnections: number;
  };
  database?: DatabaseHealthSnapshot;
  catalogMeta: Record<string, any> | null;
  activeJobs: BackgroundJobRecord[];
  recentJobs: BackgroundJobRecord[];
}

export interface DuplicateGroup {
  canonical: DriveVideo;
  duplicates: DriveVideo[];
  wastedBytes: number;
  normName: string;
}

async function authed(path: string, init: RequestInit = {}) {
  const headers: Record<string, string> = {
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (res.status === 428) {
    const body = await res.clone().json().catch(() => ({}));
    if (body?.code === 'DRIVE_RECONNECT_REQUIRED') {
      window.dispatchEvent(new CustomEvent('drive:reconnect-required'));
      throw new DriveReconnectError(
        body.error || 'Autorização com o Google Drive necessária. Reconecte o Drive.',
      );
    }
  }

  return res;
}

async function ensureOk(res: Response, fallbackMessage: string): Promise<Response> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `${fallbackMessage} (HTTP ${res.status})`);
  }
  return res;
}

export const api = {
  async getDriveStatus(): Promise<DriveAuthStatus> {
    const res = await authed('/api/drive/status');
    if (!res.ok) {
      return {
        connected: false,
        hasDriveScope: false,
        hasRefreshToken: false,
        expiresAt: null,
        needsReconnect: true,
      };
    }
    return res.json();
  },

  async disconnectDrive(): Promise<void> {
    const res = await authed('/api/drive/disconnect', { method: 'POST' });
    await ensureOk(res, 'Falha ao desconectar Google Drive.');
  },

  async searchDriveFolders(query = 'FUNDOS'): Promise<DriveFolder[]> {
    const res = await authed(`/api/drive/folders?q=${encodeURIComponent(query)}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Falha ao buscar pastas no Google Drive.');
    }
    const data = await res.json();
    return data.folders ?? [];
  },

  async queryVideos(
    params: CatalogQueryParams,
    signal?: AbortSignal,
  ): Promise<CatalogQueryResponse> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.format && params.format !== 'all') qs.set('format', params.format);
    if (params.folderId && params.folderId !== 'all') qs.set('folderId', params.folderId);
    if (params.tag) qs.set('tag', params.tag);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.color && params.color !== 'all') qs.set('color', params.color);
    if (params.language && params.language !== 'all') qs.set('language', params.language);
    if (params.favorites) qs.set('favorites', '1');
    if (params.sort) qs.set('sort', params.sort);
    if (params.groupBy && params.groupBy !== 'none') qs.set('groupBy', params.groupBy);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.groupPreviewLimit) qs.set('groupPreviewLimit', String(params.groupPreviewLimit));

    const res = await authed(`/api/videos?${qs.toString()}`, { signal });
    if (!res.ok) {
      throw new Error('Falha ao consultar catálogo de vídeos.');
    }
    return res.json();
  },

  async autocompleteVideos(q: string, signal?: AbortSignal): Promise<AutocompleteSuggestion[]> {
    const res = await authed(`/api/videos/autocomplete?q=${encodeURIComponent(q)}`, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    return data.suggestions ?? [];
  },

  async startScan(rootFolderId: string, rootFolderName = 'FUNDOS', forceFull = false): Promise<ScanJobInfo> {
    const res = await authed('/api/scan', {
      method: 'POST',
      body: JSON.stringify({ rootFolderId, rootFolderName, forceFull }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Falha ao iniciar varredura do Google Drive.');
    }
    const data = await res.json();
    return data.job;
  },

  async getScanStatus(): Promise<ScanStatusResponse> {
    const res = await authed('/api/scan/status');
    if (!res.ok) {
      return { activeJob: null, latestJob: null, syncState: null };
    }
    return res.json();
  },

  async cancelScan(): Promise<void> {
    const res = await authed('/api/scan/cancel', { method: 'POST' });
    await ensureOk(res, 'Falha ao cancelar varredura.');
  },

  async getFavorites(): Promise<string[]> {
    const res = await authed('/api/favorites');
    await ensureOk(res, 'Falha ao carregar favoritos.');
    const data = await res.json();
    return data.videoIds ?? [];
  },

  async setFavorites(videoIds: string[]): Promise<void> {
    const res = await authed('/api/favorites', {
      method: 'PUT',
      body: JSON.stringify({ videoIds }),
    });
    await ensureOk(res, 'Falha ao salvar favoritos.');
  },

  async getPreferences(): Promise<{ itemsPerPage: number; density: string } | null> {
    const res = await authed('/api/preferences');
    if (!res.ok) return null;
    return res.json();
  },

  async setPreferences(prefs: { itemsPerPage: number; density: string }): Promise<void> {
    const res = await authed('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    });
    await ensureOk(res, 'Falha ao salvar preferências.');
  },

  async getPlaylist(): Promise<DriveVideo[]> {
    const res = await authed('/api/playlist');
    if (!res.ok) return [];
    const data = await res.json();
    return data.videos ?? [];
  },

  async setPlaylist(videoIds: string[]): Promise<void> {
    const res = await authed('/api/playlist', {
      method: 'PUT',
      body: JSON.stringify({ videoIds }),
    });
    await ensureOk(res, 'Falha ao salvar playlist.');
  },

  async exportPlaylistM3u8(): Promise<Blob> {
    const res = await authed('/api/playlist/export', { method: 'POST' });
    await ensureOk(res, 'Falha ao exportar playlist.');
    return res.blob();
  },

  async getStats(): Promise<CatalogStats | null> {
    const res = await authed('/api/stats');
    await ensureOk(res, 'Falha ao carregar estatísticas do catálogo.');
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

  async getLiveChannel(): Promise<{ channel: string; key: string | null }> {
    const res = await authed('/api/live/channel');
    if (!res.ok) throw new Error('Falha ao obter canal de transmissão');
    return res.json();
  },

  async createLiveChannel(): Promise<{ channel: string; key: string | null }> {
    const res = await authed('/api/live/channel', { method: 'POST' });
    if (!res.ok) throw new Error('Falha ao criar novo canal de transmissão');
    return res.json();
  },

  async revokeLiveChannel(channel: string): Promise<void> {
    const res = await authed(`/api/live/${encodeURIComponent(channel)}/revoke`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error('Falha ao revogar canal');
  },

  async getLiveChannelState(
    channel: string,
    key?: string | null,
  ): Promise<{
    channel: string;
    videoId: string | null;
    currentTime: number;
    isPlaying: boolean;
    isMuted: boolean;
    volume: number;
    isLooping: boolean;
    videoConfig?: any;
  } | null> {
    const qs = key ? `?k=${encodeURIComponent(key)}` : '';
    const res = await authed(`/api/live/${encodeURIComponent(channel)}${qs}`);
    if (res.status === 404 || res.status === 403) return null;
    await ensureOk(res, 'Falha ao obter estado do canal ao vivo.');
    return res.json();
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
    const res = await authed(`/api/live/${encodeURIComponent(channel)}/state`, {
      method: 'POST',
      body: JSON.stringify(state),
    });
    await ensureOk(res, 'Falha ao atualizar estado da transmissão.');
  },

  async getJobsOverview(): Promise<JobsOverviewResponse | null> {
    const res = await authed('/api/jobs/overview');
    await ensureOk(res, 'Falha ao carregar telemetria de jobs.');
    return res.json();
  },

  async triggerJob(type: string, payload?: Record<string, unknown>): Promise<any> {
    const res = await authed(`/api/jobs/${encodeURIComponent(type)}/trigger`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Falha ao iniciar serviço ${type}`);
    }
    return res.json();
  },

  async cancelJob(jobId: string): Promise<void> {
    const res = await authed(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
    await ensureOk(res, 'Falha ao cancelar job.');
  },

  async pauseJobPool(pool: WorkerPoolName): Promise<void> {
    const res = await authed(`/api/jobs/pools/${encodeURIComponent(pool)}/pause`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error(`Falha ao pausar pool ${pool}`);
  },

  async resumeJobPool(pool: WorkerPoolName): Promise<void> {
    const res = await authed(`/api/jobs/pools/${encodeURIComponent(pool)}/resume`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error(`Falha ao retomar pool ${pool}`);
  },
};
