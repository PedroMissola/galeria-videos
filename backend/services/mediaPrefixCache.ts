import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger.js';
import { MEDIA_CACHE_DIR } from '../config/paths.js';

// Quantos MB iniciais de cada vídeo ficam em disco (acelera início e seeks repetidos)
export const MEDIA_PREFIX_MAX_BYTES = (() => {
  const raw = Number(process.env.MEDIA_CACHE_PREFIX_MB);
  return (Number.isFinite(raw) && raw > 0 ? raw : 4) * 1024 * 1024;
})();

// Teto total do cache em disco; acima disso, os itens menos usados saem (LRU por mtime)
const CACHE_MAX_TOTAL_BYTES = (() => {
  const raw = Number(process.env.MEDIA_CACHE_MAX_MB);
  return (Number.isFinite(raw) && raw > 0 ? raw : 512) * 1024 * 1024;
})();

// Abaixo disso não vale gravar: é só um fragmento de probe
export const MIN_PREFIX_BYTES = 256 * 1024;

let writesSincePrune = 0;
let pruning = false;

export function prefixCachePath(ownerUserId: string, videoId: string): string {
  const key = crypto.createHash('sha1').update(`${ownerUserId}:${videoId}`).digest('hex');
  return path.join(MEDIA_CACHE_DIR, `${key}.prefix`);
}

export async function getCachedPrefixSize(ownerUserId: string, videoId: string): Promise<number> {
  try {
    const st = await fsp.stat(prefixCachePath(ownerUserId, videoId));
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

export async function writeCachedPrefix(
  ownerUserId: string,
  videoId: string,
  data: Buffer,
): Promise<void> {
  if (data.length < MIN_PREFIX_BYTES) return;

  const target = prefixCachePath(ownerUserId, videoId);
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;

  try {
    await fsp.mkdir(MEDIA_CACHE_DIR, { recursive: true });
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, target);

    writesSincePrune += 1;
    if (writesSincePrune >= 10) {
      writesSincePrune = 0;
      pruneMediaCache().catch(() => {});
    }
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    logger.warn('Failed to write media prefix cache', {
      videoId,
      error: (err as Error).message,
    });
  }
}

export async function pruneMediaCache(): Promise<number> {
  if (pruning) return 0;
  pruning = true;

  try {
    const entries = await fsp.readdir(MEDIA_CACHE_DIR).catch(() => [] as string[]);
    const prefixNames = entries.filter((name) => name.endsWith('.prefix'));

    const stats = await Promise.all(
      prefixNames.map(async (name) => {
        const full = path.join(MEDIA_CACHE_DIR, name);
        const st = await fsp.stat(full).catch(() => null);
        return st ? { full, size: st.size, mtimeMs: st.mtimeMs } : null;
      }),
    );

    const valid = stats.filter(
      (s): s is { full: string; size: number; mtimeMs: number } => Boolean(s),
    );
    let total = valid.reduce((acc, f) => acc + f.size, 0);
    if (total <= CACHE_MAX_TOTAL_BYTES) return 0;

    valid.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let removed = 0;
    for (const file of valid) {
      if (total <= CACHE_MAX_TOTAL_BYTES) break;
      await fsp.unlink(file.full).catch(() => {});
      total -= file.size;
      removed += 1;
    }
    return removed;
  } catch {
    return 0;
  } finally {
    pruning = false;
  }
}

export async function getMediaCacheStats(): Promise<{
  entries: number;
  totalBytes: number;
  prefixMaxBytes: number;
  maxTotalBytes: number;
}> {
  const entries = await fsp.readdir(MEDIA_CACHE_DIR).catch(() => [] as string[]);
  const prefixNames = entries.filter((name) => name.endsWith('.prefix'));

  let totalBytes = 0;
  for (const name of prefixNames) {
    const st = await fsp.stat(path.join(MEDIA_CACHE_DIR, name)).catch(() => null);
    if (st) totalBytes += st.size;
  }

  return {
    entries: prefixNames.length,
    totalBytes,
    prefixMaxBytes: MEDIA_PREFIX_MAX_BYTES,
    maxTotalBytes: CACHE_MAX_TOTAL_BYTES,
  };
}
