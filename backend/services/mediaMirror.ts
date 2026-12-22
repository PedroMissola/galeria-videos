import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';

/**
 * Fonte secundária (espelho) de um vídeo.
 * - kind 'drive': outro arquivo no Google Drive (id do arquivo), servido com o token do usuário.
 * - kind 'http': URL http(s) própria, com suporte a Range.
 */
export interface MirrorSource {
  kind: 'drive' | 'http';
  /** URL http(s) quando kind = 'http' */
  url: string;
  /** id do arquivo no Drive quando kind = 'drive' */
  fileId: string;
  label: string;
}

interface CacheEntry {
  value: MirrorSource | null;
  expiresAt: number;
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, CacheEntry>();

function keyOf(ownerUserId: string, videoId: string): string {
  return `${ownerUserId}:${videoId}`;
}

export function parseMirrorUrl(raw: string): MirrorSource | null {
  const value = String(raw || '').trim();
  if (!value) return null;

  if (value.toLowerCase().startsWith('drive:')) {
    const fileId = value.slice(6).trim();
    if (!fileId) return null;
    return { kind: 'drive', fileId, url: '', label: 'mirror:drive' };
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return { kind: 'http', fileId: '', url: parsed.toString(), label: `mirror:${parsed.host}` };
  } catch {
    return null;
  }
}

export async function getMirrorSource(
  ownerUserId: string,
  videoId: string,
): Promise<MirrorSource | null> {
  const key = keyOf(ownerUserId, videoId);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  let value: MirrorSource | null = null;
  try {
    const row = db
      .prepare('SELECT url FROM video_mirrors WHERE user_id = ? AND video_id = ? LIMIT 1')
      .get(ownerUserId, videoId) as { url?: string } | undefined;
    if (row?.url) value = parseMirrorUrl(row.url);
  } catch (err) {
    logger.warn('Falha ao ler espelho do vídeo', {
      videoId,
      error: (err as Error).message,
    });
  }

  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export function setMirrorSource(
  ownerUserId: string,
  videoId: string,
  rawUrl: string,
): MirrorSource | null {
  const parsed = parseMirrorUrl(rawUrl);
  if (!parsed) return null;

  db.prepare(
    `INSERT INTO video_mirrors (user_id, video_id, url, created_at)
     VALUES (?, ?, ?, unixepoch())
     ON CONFLICT(user_id, video_id) DO UPDATE SET url = excluded.url, created_at = unixepoch()`,
  ).run(ownerUserId, videoId, String(rawUrl).trim());

  cache.delete(keyOf(ownerUserId, videoId));
  return parsed;
}

export function clearMirrorSource(ownerUserId: string, videoId: string): void {
  db.prepare('DELETE FROM video_mirrors WHERE user_id = ? AND video_id = ?').run(
    ownerUserId,
    videoId,
  );
  cache.delete(keyOf(ownerUserId, videoId));
}

export function getMirrorStats(): { configured: number } {
  try {
    const row = db.prepare('SELECT COUNT(*) AS c FROM video_mirrors').get() as { c: number };
    return { configured: row?.c ?? 0 };
  } catch {
    return { configured: 0 };
  }
}
