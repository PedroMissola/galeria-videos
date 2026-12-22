import type { DriveVideo } from '../types/index.js';

export function mapVideo(row: any): DriveVideo {
  const width = Number(row.width || 0);
  const height = Number(row.height || 0);
  const sizeBytes = Number(row.size_bytes || 0);
  const durationSeconds = Number(row.duration_seconds || 0);

  return {
    id: String(row.id),
    name: String(row.name),
    mimeType: String(row.mime_type || 'video/mp4'),
    sizeBytes,
    sizeFormatted: formatBytes(sizeBytes),
    createdTime: row.created_time || undefined,
    modifiedTime: row.modified_time || undefined,
    thumbnailLink: row.thumbnail_link || undefined,
    webViewLink: row.web_view_link || undefined,
    webContentLink: row.web_content_link || undefined,
    width,
    height,
    durationSeconds,
    durationFormatted: formatDuration(durationSeconds),
    aspectRatio: height > 0 ? width / height : 0,
    aspectRatioLabel: row.aspect_ratio_label || '',
    resolutionLabel: row.resolution_label || '',
    folderId: row.folder_id || undefined,
    folderName: row.folder_name || 'FUNDOS',
    folderPath: row.folder_path || 'FUNDOS',
    isUltrawide: Boolean(row.is_ultrawide),
    is4K: Boolean(row.is_4k),
    is1440p: Boolean(row.is_1440p),
    is1080p: Boolean(row.is_1080p),
    is720p: Boolean(row.is_720p),
    isVertical: Boolean(row.is_vertical),
    isSquare: Boolean(row.is_square),
    is4_3: Boolean(row.is_4_3),
    aspectRatioKey: row.aspect_ratio_key || undefined,
    resolutionKey: row.resolution_key || undefined,
    formatKey: row.format_key || row.formato_resolucao || undefined,
    isFavorite: row.is_favorite !== undefined ? Boolean(row.is_favorite) : undefined,
    versionsCount: row.versions_count !== undefined ? Number(row.versions_count) : undefined,

    // Pipeline fields
    nomePrincipal: row.nome_principal || undefined,
    formatoResolucao: row.format_key || row.formato_resolucao || undefined,
    tagsExtraidas: parseTags(row.tags_extraidas),
    categoriaAgrupamento: row.categoria_agrupamento || undefined,
    extensao: row.extensao || undefined,

    // ML 3-Layer fields
    cleanName: row.clean_name || undefined,
    mlFamily: row.ml_family || undefined,
    mlSubfamily: row.ml_subfamily || undefined,
    functionalCategory: row.functional_category || undefined,
    colors: parseTags(row.colors_json),
    modifiers: parseTags(row.modifiers_json),
    language: row.language || undefined,
    mediaStatus: row.media_status === 'corrupted' ? 'corrupted' : 'valid',
    nameFormatMismatch: Boolean(row.name_format_mismatch),
  };
}

function parseTags(raw: any): string[] | undefined {
  if (!raw) return undefined;
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function formatBytes(b: number): string {
  if (!b || b <= 0) return '0 B';
  const k = 1024;
  const s = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(s.length - 1, Math.floor(Math.log(b) / Math.log(k)));
  return `${(b / Math.pow(k, i)).toFixed(1)} ${s[i]}`;
}

export function formatDuration(sec: number): string {
  if (!sec || isNaN(sec) || sec <= 0) return '00:00';
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  const hours = Math.floor(mins / 60);
  if (hours > 0) {
    const remMins = mins % 60;
    return `${hours}:${remMins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}