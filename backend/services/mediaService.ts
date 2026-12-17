import type { Request, Response } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';
import { THUMB_CACHE_DIR } from '../config/paths.js';
import { DriveAuthError, getValidDriveAccessToken } from './driveAuth.js';
import { resourceGuard } from '../runtime/resourceGuard.js';
import { eventBus } from '../runtime/eventBus.js';

const MAX_CACHED_THUMBS = 1500;
const MAX_THUMB_BYTES = 5 * 1024 * 1024;
const THUMB_BUCKETS = [480, 640, 960, 1200] as const;
const VALID_RANGE_RE = /^bytes=\d*-\d*(,\s*\d*-\d*)*$/i;

if (!fs.existsSync(THUMB_CACHE_DIR)) {
  fs.mkdirSync(THUMB_CACHE_DIR, { recursive: true });
}

let writesSincePrune = 0;
let isPruningThumbs = false;

function detectImageContentType(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return 'image/webp';
}

async function pruneThumbCacheIfNeeded() {
  writesSincePrune += 1;
  if (writesSincePrune < 50 || isPruningThumbs) return;
  writesSincePrune = 0;
  isPruningThumbs = true;

  try {
    const entries = await fsp.readdir(THUMB_CACHE_DIR);
    if (entries.length <= MAX_CACHED_THUMBS) return;

    const stats = await Promise.all(
      entries.map(async (name) => {
        const full = path.join(THUMB_CACHE_DIR, name);
        const st = await fsp.stat(full).catch(() => null);
        return st ? { full, mtimeMs: st.mtimeMs } : null;
      }),
    );

    const valid = stats.filter((s): s is { full: string; mtimeMs: number } => Boolean(s));
    if (valid.length <= MAX_CACHED_THUMBS) return;

    valid.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const toRemove = valid.slice(0, valid.length - MAX_CACHED_THUMBS);
    await Promise.all(toRemove.map((f) => fsp.unlink(f.full).catch(() => {})));
  } catch {
    // Non-fatal
  } finally {
    isPruningThumbs = false;
  }
}

function normalizeThumbWidth(rawWidth: number): number {
  for (const b of THUMB_BUCKETS) {
    if (rawWidth <= b) return b;
  }
  return 1200;
}

export async function streamVideoFromDrive(opts: {
  req: Request;
  res: Response;
  ownerUserId: string;
  videoId: string;
  disposition: 'inline' | 'attachment';
}): Promise<void> {
  const { req, res, ownerUserId, videoId, disposition } = opts;

  const videoRow = db
    .prepare('SELECT id, name, mime_type, size_bytes FROM videos WHERE user_id = ? AND id = ? LIMIT 1')
    .get(ownerUserId, videoId) as
    | { id: string; name: string; mime_type?: string; size_bytes?: number }
    | undefined;

  if (!videoRow) {
    res.status(404).json({ error: 'Vídeo não encontrado no catálogo do usuário.' });
    return;
  }

  const rawRange = req.headers.range ? String(req.headers.range).trim() : '';
  if (rawRange && !VALID_RANGE_RE.test(rawRange)) {
    res.status(416).json({ error: 'Cabeçalho Range inválido.' });
    return;
  }

  const abortController = new AbortController();
  const onClose = () => abortController.abort();
  req.on('close', onClose);
  resourceGuard.beginStream();

  try {
    const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(videoId)}?alt=media&supportsAllDrives=true`;

    const fetchUpstream = async (forceRefresh: boolean) => {
      const token = await getValidDriveAccessToken(ownerUserId, forceRefresh);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: '*/*',
      };
      if (rawRange) {
        headers.Range = rawRange;
      }
      return fetch(driveUrl, { headers, signal: abortController.signal });
    };

    let driveRes = await fetchUpstream(false);
    if (driveRes.status === 401) {
      await driveRes.body?.cancel().catch(() => {});
      driveRes = await fetchUpstream(true);
    }

    if (!driveRes.ok && driveRes.status !== 206) {
      await driveRes.body?.cancel().catch(() => {});
      logger.warn('Google Drive media stream returned error', {
        status: driveRes.status,
        videoId,
        ownerUserId,
      });
      if (!res.headersSent) {
        res.status(driveRes.status).json({
          error: `Google Drive API (${driveRes.status}): ${driveRes.statusText}`,
        });
      }
      return;
    }

    const contentType = driveRes.headers.get('content-type') || videoRow.mime_type || 'video/mp4';
    const contentLength = driveRes.headers.get('content-length');
    const contentRange = driveRes.headers.get('content-range');
    const fileName = videoRow.name || `video-${videoId}.mp4`;
    const safeAsciiName = fileName.replace(/["\r\n]/g, '');
    const encodedName = encodeURIComponent(fileName);

    res.status(driveRes.status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, no-store');

    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (disposition === 'attachment') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
      );
    } else {
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
      );
    }

    if (!driveRes.body) {
      if (!res.headersSent) res.status(500).end();
      return;
    }

    // @ts-expect-error - Readable.fromWeb supports Web ReadableStream
    const nodeStream = Readable.fromWeb(driveRes.body);
    await pipeline(nodeStream, res);
  } catch (err: any) {
    const isClientAbort =
      abortController.signal.aborted ||
      err?.name === 'AbortError' ||
      err?.code === 'ERR_STREAM_PREMATURE_CLOSE' ||
      err?.code === 'ECONNRESET';

    if (isClientAbort) {
      return;
    }

    if (err instanceof DriveAuthError) {
      if (!res.headersSent) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      return;
    }

    logger.error('Error streaming video from Google Drive', {
      videoId,
      ownerUserId,
      error: err?.message || String(err),
    });
    if (!res.headersSent) {
      res.status(502).json({ error: 'Falha ao transmitir vídeo do Google Drive.' });
    }
  } finally {
    resourceGuard.endStream();
    req.off('close', onClose);
  }
}

export async function serveVideoThumbnail(opts: {
  req: Request;
  res: Response;
  ownerUserId: string;
  videoId: string;
  width: number;
}): Promise<void> {
  const { req, res, ownerUserId, videoId } = opts;
  const w = normalizeThumbWidth(opts.width);
  const h = Math.round(w * 0.5625);

  const row = db
    .prepare('SELECT id, thumbnail_link FROM videos WHERE user_id = ? AND id = ? LIMIT 1')
    .get(ownerUserId, videoId) as { id: string; thumbnail_link?: string | null } | undefined;

  if (!row) {
    res.status(404).end();
    return;
  }

  const cacheKey = crypto
    .createHash('sha1')
    .update(`${ownerUserId}:${videoId}:${w}`)
    .digest('hex');
  const cachePath = path.join(THUMB_CACHE_DIR, `${cacheKey}.img`);
  const etag = `"thumb-${cacheKey}"`;

  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return;
  }

  // 1. Try disk cache first
  try {
    const buf = await fsp.readFile(cachePath);
    res.setHeader('Content-Type', detectImageContentType(buf));
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=86400, stale-while-revalidate=604800');
    res.send(buf);
    return;
  } catch {
    // Cache miss
  }

  // 2. Download from thumbnail_link or refresh link from Drive API
  const buildThumbUrl = (rawLink: string) => {
    const base = rawLink.replace(/=[swh]\d+.*$/, '');
    return `${base}=w${w}-h${h}-rw-nu`;
  };

  let thumbLink = row.thumbnail_link || null;
  let imgRes: globalThis.Response | null = null;

  if (thumbLink) {
    try {
      const candidate = await fetch(buildThumbUrl(thumbLink), {
        signal: AbortSignal.timeout(8000),
      });
      if (candidate.ok) {
        imgRes = candidate;
      }
    } catch {
      // Will try refreshing from Drive API
    }
  }

  if (!imgRes) {
    try {
      const token = await getValidDriveAccessToken(ownerUserId);
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          videoId,
        )}?fields=thumbnailLink&supportsAllDrives=true`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as { thumbnailLink?: string };
        if (meta.thumbnailLink) {
          thumbLink = meta.thumbnailLink;
          try {
            db.prepare('UPDATE videos SET thumbnail_link = ? WHERE user_id = ? AND id = ?').run(
              thumbLink,
              ownerUserId,
              videoId,
            );
          } catch (dbErr) {
            logger.warn('Failed to persist refreshed thumbnail_link', {
              videoId,
              error: (dbErr as Error).message,
            });
          }
          const candidate = await fetch(buildThumbUrl(thumbLink), {
            signal: AbortSignal.timeout(8000),
          });
          if (candidate.ok) {
            imgRes = candidate;
          }
        }
      }
    } catch (err) {
      logger.warn('Failed to refresh thumbnail from Google Drive', {
        videoId,
        ownerUserId,
        error: (err as Error).message,
      });
    }
  }

  if (!imgRes) {
    res.status(404).end();
    return;
  }

  const declaredLen = Number(imgRes.headers.get('content-length') || 0);
  if (declaredLen > MAX_THUMB_BYTES) {
    await imgRes.body?.cancel().catch(() => {});
    res.status(413).end();
    return;
  }

  const contentType = imgRes.headers.get('content-type') || 'image/webp';
  const arrayBuf = await imgRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  if (buffer.length > MAX_THUMB_BYTES) {
    res.status(413).end();
    return;
  }

  const tmpCachePath = `${cachePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fsp
    .writeFile(tmpCachePath, buffer)
    .then(() => fsp.rename(tmpCachePath, cachePath))
    .then(() => pruneThumbCacheIfNeeded())
    .catch(() => fsp.unlink(tmpCachePath).catch(() => {}));

  res.setHeader('Content-Type', contentType);
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=86400, stale-while-revalidate=604800');
  res.send(buffer);
}

export function getThumbnailCachePath(ownerUserId: string, videoId: string, width = 640): string {
  const w = normalizeThumbWidth(width);
  const cacheKey = crypto
    .createHash('sha1')
    .update(`${ownerUserId}:${videoId}:${w}`)
    .digest('hex');
  return path.join(THUMB_CACHE_DIR, `${cacheKey}.img`);
}

export function isThumbnailCached(ownerUserId: string, videoId: string, width = 640): boolean {
  return fs.existsSync(getThumbnailCachePath(ownerUserId, videoId, width));
}

export async function pruneThumbCache(): Promise<number> {
  if (isPruningThumbs) return 0;
  isPruningThumbs = true;
  try {
    const entries = await fsp.readdir(THUMB_CACHE_DIR);
    if (entries.length <= MAX_CACHED_THUMBS) return 0;

    const stats = await Promise.all(
      entries.map(async (name) => {
        const full = path.join(THUMB_CACHE_DIR, name);
        const st = await fsp.stat(full).catch(() => null);
        return st ? { full, mtimeMs: st.mtimeMs } : null;
      }),
    );

    const valid = stats.filter((s): s is { full: string; mtimeMs: number } => Boolean(s));
    if (valid.length <= MAX_CACHED_THUMBS) return 0;

    valid.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const toRemove = valid.slice(0, valid.length - MAX_CACHED_THUMBS);
    await Promise.all(toRemove.map((f) => fsp.unlink(f.full).catch(() => {})));
    return toRemove.length;
  } catch {
    return 0;
  } finally {
    isPruningThumbs = false;
  }
}

export async function warmThumbnailsForVideos(
  ownerUserId: string,
  videoIds: string[],
  width = 640,
  signal?: AbortSignal,
): Promise<{ warmed: number; skipped: number }> {
  const w = normalizeThumbWidth(width);
  const h = Math.round(w * 0.5625);
  let warmed = 0;
  let skipped = 0;

  const buildThumbUrl = (rawLink: string) => {
    const base = rawLink.replace(/=[swh]\d+.*$/, '');
    return `${base}=w${w}-h${h}-rw-nu`;
  };

  for (const videoId of videoIds) {
    if (signal?.aborted) break;
    // Yield if user started playing a video
    if (resourceGuard.getTelemetry().activeMediaStreams > 0) break;

    const cachePath = getThumbnailCachePath(ownerUserId, videoId, w);
    if (fs.existsSync(cachePath)) {
      skipped += 1;
      continue;
    }

    const row = db
      .prepare('SELECT thumbnail_link FROM videos WHERE user_id = ? AND id = ? LIMIT 1')
      .get(ownerUserId, videoId) as { thumbnail_link?: string | null } | undefined;

    if (!row) {
      skipped += 1;
      continue;
    }

    let imgRes: globalThis.Response | null = null;
    if (row.thumbnail_link) {
      try {
        const c = await fetch(buildThumbUrl(row.thumbnail_link), {
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
        });
        if (c.ok) imgRes = c;
      } catch {}
    }

    if (!imgRes) {
      try {
        const token = await getValidDriveAccessToken(ownerUserId);
        const metaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            videoId,
          )}?fields=thumbnailLink&supportsAllDrives=true`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
          },
        );
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as { thumbnailLink?: string };
          if (meta.thumbnailLink) {
            try {
              db.prepare('UPDATE videos SET thumbnail_link = ? WHERE user_id = ? AND id = ?').run(
                meta.thumbnailLink,
                ownerUserId,
                videoId,
              );
            } catch {}
            const c = await fetch(buildThumbUrl(meta.thumbnailLink), {
              signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
            });
            if (c.ok) imgRes = c;
          }
        }
      } catch {
        // Stop warming on auth error or network failure
      }
    }

    if (imgRes) {
      try {
        const buf = Buffer.from(await imgRes.arrayBuffer());
        await fsp.writeFile(cachePath, buf);
        warmed += 1;
        eventBus.emitToUser(ownerUserId, 'thumbnail:ready', { videoId, width: w });
      } catch {
        skipped += 1;
      }
    } else {
      skipped += 1;
    }
  }

  if (warmed > 0) {
    pruneThumbCache().catch(() => {});
  }
  return { warmed, skipped };
}
