import type { Request, Response } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';
import { THUMB_CACHE_DIR } from '../config/paths.js';
import { DriveAuthError, getValidDriveAccessToken } from './driveAuth.js';
import { resourceGuard } from '../runtime/resourceGuard.js';
import { streamMetrics } from '../runtime/streamMetrics.js';
import { eventBus } from '../runtime/eventBus.js';
import { createJitterBuffer } from '../runtime/streamBuffer.js';
import {
  getCachedPrefixSize,
  writeCachedPrefix,
  prefixCachePath,
  MIN_PREFIX_BYTES,
  MEDIA_PREFIX_MAX_BYTES,
} from './mediaPrefixCache.js';
import { faststartPath, getFaststartSize, maybeEnqueueFaststart } from './mediaFaststart.js';
import { getMirrorSource } from './mediaMirror.js';

const MAX_CACHED_THUMBS = 1500;
const MAX_THUMB_BYTES = 5 * 1024 * 1024;
const THUMB_BUCKETS = [480, 640, 960, 1200] as const;
const VALID_RANGE_RE = /^bytes=\d*-\d*(,\s*\d*-\d*)*$/i;
// O <video> do OBS/browser só entende um intervalo; múltiplos ranges geram multipart/byteranges
const DRIVE_FIRST_BYTE_TIMEOUT_MS = 20_000;
const DRIVE_IDLE_TIMEOUT_MS = 45_000;
// Teto de transmissões simultâneas: protege a memória do processo contra picos
export const MAX_CONCURRENT_MEDIA_STREAMS = (() => {
  const raw = Number(process.env.MAX_CONCURRENT_MEDIA_STREAMS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 8;
})();

// Buffer de jitter por stream (env opcional MEDIA_STREAM_BUFFER_MB, padrão 4 MB)
export const STREAM_BUFFER_BYTES = (() => {
  const raw = Number(process.env.MEDIA_STREAM_BUFFER_MB);
  return (Number.isFinite(raw) && raw > 0 ? raw : 4) * 1024 * 1024;
})();
export const STREAM_PREBUFFER_BYTES = Math.min(STREAM_BUFFER_BYTES, 1024 * 1024);
export const STREAM_PREBUFFER_MAX_WAIT_MS = 1500;

function clientClosedError(): Error {
  const err = new Error('client_closed');
  err.name = 'AbortError';
  return err;
}

/** Escreve um Readable na resposta respeitando backpressure (drain) e desconexão do cliente. */
async function writeStreamToResponse(
  src: Readable,
  res: Response,
  onBytes: (n: number) => void,
): Promise<void> {
  for await (const chunk of src) {
    onBytes(chunk.length);
    if (res.destroyed) throw clientClosedError();
    if (!res.write(chunk)) {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          res.off('drain', onDrain);
          res.off('close', onClose);
        };
        const onDrain = () => {
          cleanup();
          resolve();
        };
        const onClose = () => {
          cleanup();
          reject(clientClosedError());
        };
        res.once('drain', onDrain);
        res.once('close', onClose);
      });
    }
  }
}

/**
 * Decide se o range pedido pode ser atendido (total ou parcialmente) pelo prefixo em cache.
 * Retorna null quando o cache não cobre o início pedido ou o range é de sufixo.
 */
function planPrefixCacheServe(
  rawRange: string,
  totalBytes: number,
  cachedSize: number,
): { start: number; end: number; partial: boolean; status: number } | null {
  let start = 0;
  let end = totalBytes - 1;
  let hadRange = false;

  if (rawRange) {
    const match = /^bytes=(\d+)-(\d*)$/i.exec(rawRange);
    if (!match) return null;
    hadRange = true;
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : totalBytes - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (end < start) return null;
  if (end > totalBytes - 1) end = totalBytes - 1;
  if (start >= cachedSize) return null;

  return { start, end, partial: end >= cachedSize, status: hadRange ? 206 : 200 };
}

function normalizeRangeHeader(header: string): string {
  const first = header.replace(/^bytes=/i, '').split(',')[0]?.trim() || '';
  return first ? `bytes=${first}` : '';
}

/** Interpreta um único intervalo (inclusive sufixo) contra o tamanho total do arquivo. */
function parseSingleRange(
  rawRange: string,
  totalBytes: number,
): { start: number; end: number; partial: boolean } | null {
  if (totalBytes <= 0) return null;
  if (!rawRange) return { start: 0, end: totalBytes - 1, partial: false };

  const match = /^bytes=(\d*)-(\d*)$/i.exec(rawRange);
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalBytes - suffix);
    end = totalBytes - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : totalBytes - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start > end || start >= totalBytes) return null;
  if (end > totalBytes - 1) end = totalBytes - 1;
  return { start, end, partial: true };
}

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

interface UpstreamSource {
  label: string;
  needsToken: boolean;
  buildUrl: () => string;
  headers: (token: string | null) => Record<string, string>;
}

function driveFileUrl(fileId: string): string {
  return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId,
  )}?alt=media&supportsAllDrives=true`;
}

/**
 * Fontes de entrega do vídeo, em ordem de preferência: o Drive (primária) e, quando
 * configurado, o espelho (segunda fonte) usado se a primária falhar.
 */
async function resolveUpstreamSources(
  ownerUserId: string,
  videoId: string,
): Promise<UpstreamSource[]> {
  const primary: UpstreamSource = {
    label: 'drive',
    needsToken: true,
    buildUrl: () => driveFileUrl(videoId),
    headers: (token) => ({ Authorization: `Bearer ${token}`, Accept: '*/*' }),
  };

  const mirror = await getMirrorSource(ownerUserId, videoId).catch(() => null);
  if (!mirror) return [primary];

  if (mirror.kind === 'drive') {
    return [
      primary,
      {
        label: mirror.label,
        needsToken: true,
        buildUrl: () => driveFileUrl(mirror.fileId),
        headers: (token) => ({ Authorization: `Bearer ${token}`, Accept: '*/*' }),
      },
    ];
  }

  return [
    primary,
    {
      label: mirror.label,
      needsToken: false,
      buildUrl: () => mirror.url,
      headers: () => ({ Accept: '*/*' }),
    },
  ];
}

export async function streamVideoFromDrive(opts: {
  req: Request;
  res: Response;
  ownerUserId: string;
  videoId: string;
  disposition: 'inline' | 'attachment';
  /** Linha do catálogo já resolvida (usada pelo worker de mídia, que não consulta o banco). */
  videoRow?: { id: string; name: string; mime_type?: string; size_bytes?: number };
}): Promise<void> {
  const { req, res, ownerUserId, videoId, disposition } = opts;

  // Circuit breaker do Drive: com backoff ativo, recusa rápido em vez de enfileirar conexões
  const driveBackoffMs = resourceGuard.getDriveBackoffRemainingMs();
  if (driveBackoffMs > 0) {
    const retryAfterSec = Math.max(1, Math.ceil(driveBackoffMs / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(503).json({
      error: 'Google Drive em limite temporário. Tente novamente em instantes.',
      code: 'DRIVE_BACKOFF',
      retryAfterSeconds: retryAfterSec,
    });
    streamMetrics.begin(videoId).finish('circuit_open', 503);
    return;
  }

  // Limite de transmissões simultâneas
  if (resourceGuard.getActiveStreams() >= MAX_CONCURRENT_MEDIA_STREAMS) {
    res.setHeader('Retry-After', '5');
    res.status(503).json({
      error: 'Limite de transmissões simultâneas atingido. Tente novamente em instantes.',
      code: 'STREAM_LIMIT',
    });
    streamMetrics.begin(videoId).finish('stream_limit', 503);
    return;
  }

  const videoRow =
    opts.videoRow ??
    (db
      .prepare('SELECT id, name, mime_type, size_bytes FROM videos WHERE user_id = ? AND id = ? LIMIT 1')
      .get(ownerUserId, videoId) as
      | { id: string; name: string; mime_type?: string; size_bytes?: number }
      | undefined);

  if (!videoRow) {
    res.status(404).json({ error: 'Vídeo não encontrado no catálogo do usuário.' });
    return;
  }

  const rawRangeHeader = req.headers.range ? String(req.headers.range).trim() : '';
  if (rawRangeHeader && !VALID_RANGE_RE.test(rawRangeHeader)) {
    res.status(416).json({ error: 'Cabeçalho Range inválido.' });
    return;
  }
  const rawRange = rawRangeHeader ? normalizeRangeHeader(rawRangeHeader) : '';

  // Abort do cliente (conexão fechada) e abort por tentativa (timeout de primeiro byte/inatividade)
  const clientAbort = new AbortController();
  let abortReason: 'client' | 'timeout' | null = null;
  let attemptController: AbortController | null = null;
  const abortClient = () => {
    if (clientAbort.signal.aborted) return;
    abortReason = 'client';
    clientAbort.abort();
    attemptController?.abort();
  };
  const abortAttempt = () => {
    if (abortReason === 'client') return;
    abortReason = 'timeout';
    attemptController?.abort();
  };

  let firstByteTimer: NodeJS.Timeout | null = null;
  let idleTimer: NodeJS.Timeout | null = null;
  const clearTimers = () => {
    if (firstByteTimer) {
      clearTimeout(firstByteTimer);
      firstByteTimer = null;
    }
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => abortAttempt(), DRIVE_IDLE_TIMEOUT_MS);
  };

  // A desconexão do OBS/browser chega em res 'close'; req 'close' pode disparar antes do fim do corpo
  const onResClose = () => {
    if (!res.writableEnded) abortClient();
  };
  res.on('close', onResClose);
  const streamHandle = streamMetrics.begin(videoId);
  resourceGuard.beginStream();
  let prefixCapture: { chunks: Buffer[]; bytes: number } | null = null;

  try {
    const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(videoId)}?alt=media&supportsAllDrives=true`;

    // Arquivo remuxado com faststart (moov no início): entrega direto do disco, sem Drive
    const totalBytes = Number(videoRow.size_bytes) || 0;
    const faststartSize = await getFaststartSize(ownerUserId, videoId).catch(() => 0);
    if (faststartSize > 0) {
      const plan = parseSingleRange(rawRange, faststartSize);
      if (!plan) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${faststartSize}`);
        res.json({ error: 'Intervalo solicitado fora do arquivo.' });
        streamHandle.finish('completed', 416);
        return;
      }

      const fsPath = faststartPath(ownerUserId, videoId);
      const fsName = videoRow.name || `video-${videoId}.mp4`;
      const fsSafeAscii = fsName.replace(/["\r\n]/g, '');
      const fsEncoded = encodeURIComponent(fsName);

      res.status(plan.partial ? 206 : 200);
      res.setHeader('Content-Type', videoRow.mime_type || 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Length', String(plan.end - plan.start + 1));
      if (plan.partial) {
        res.setHeader('Content-Range', `bytes ${plan.start}-${plan.end}/${faststartSize}`);
      }
      res.setHeader(
        'Content-Disposition',
        disposition === 'attachment'
          ? `attachment; filename="${fsSafeAscii}"; filename*=UTF-8''${fsEncoded}`
          : `inline; filename="${fsSafeAscii}"; filename*=UTF-8''${fsEncoded}`,
      );

      streamHandle.markFirstByte();
      // Atualiza o mtime para o LRU do cache de faststart
      fsp.utimes(fsPath, new Date(), new Date()).catch(() => {});

      const faststartStream = fs.createReadStream(fsPath, {
        start: plan.start,
        end: plan.end,
      });
      await writeStreamToResponse(faststartStream, res, (n) => streamHandle.addBytes(n));
      res.end();
      streamHandle.finish('completed', res.statusCode);
      return;
    }

    // Sem faststart ainda: enfileira o remux (roda em segundo plano, fora do horário de pico)
    if (totalBytes > 0) {
      maybeEnqueueFaststart({ ownerUserId, videoId, sizeBytes: totalBytes });
    }

    // Cache de prefixo: se os primeiros MB do vídeo já estão em disco, serve deles
    const cachedPrefixSize =
      totalBytes > 0 ? await getCachedPrefixSize(ownerUserId, videoId).catch(() => 0) : 0;
    const cachePlan =
      cachedPrefixSize > 0 ? planPrefixCacheServe(rawRange, totalBytes, cachedPrefixSize) : null;

    if (cachePlan) {
      const cachePath = prefixCachePath(ownerUserId, videoId);
      const cacheContentType = videoRow.mime_type || 'video/mp4';
      const cacheFileName = videoRow.name || `video-${videoId}.mp4`;
      const cacheSafeAscii = cacheFileName.replace(/["\r\n]/g, '');
      const cacheEncoded = encodeURIComponent(cacheFileName);

      res.status(cachePlan.status);
      res.setHeader('Content-Type', cacheContentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Length', String(cachePlan.end - cachePlan.start + 1));
      if (cachePlan.status === 206) {
        res.setHeader('Content-Range', `bytes ${cachePlan.start}-${cachePlan.end}/${totalBytes}`);
      }
      res.setHeader(
        'Content-Disposition',
        disposition === 'attachment'
          ? `attachment; filename="${cacheSafeAscii}"; filename*=UTF-8''${cacheEncoded}`
          : `inline; filename="${cacheSafeAscii}"; filename*=UTF-8''${cacheEncoded}`,
      );

      streamHandle.markFirstByte();

      const prefixEnd = Math.min(cachePlan.end, cachedPrefixSize - 1);
      const prefixStream = fs.createReadStream(cachePath, {
        start: cachePlan.start,
        end: prefixEnd,
      });
      await writeStreamToResponse(prefixStream, res, (n) => streamHandle.addBytes(n));

      if (!cachePlan.partial) {
        res.end();
        streamHandle.finish('completed', cachePlan.status);
        return;
      }

      // O range pedido passa do prefixo: busca o restante no Drive
      armIdleTimer();
      const fetchRest = async (forceRefresh: boolean) => {
        attemptController = new AbortController();
        if (clientAbort.signal.aborted) attemptController.abort();
        const token = await getValidDriveAccessToken(ownerUserId, forceRefresh);
        return fetch(driveUrl, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: '*/*',
            Range: `bytes=${cachedPrefixSize}-${cachePlan.end}`,
          },
          signal: attemptController.signal,
        });
      };

      let restRes = await fetchRest(false);
      if (restRes.status === 401) {
        await restRes.body?.cancel().catch(() => {});
        restRes = await fetchRest(true);
      }

      if (!restRes.ok && restRes.status !== 206) {
        await restRes.body?.cancel().catch(() => {});
        if (restRes.status === 429 || restRes.status >= 500) {
          const retryAfterHeader = restRes.headers.get('retry-after');
          const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 0;
          resourceGuard.reportDriveBackoff(Math.max(retryAfterMs || 0, 5000));
        }
        logger.warn('Google Drive media stream returned error (cache continuation)', {
          status: restRes.status,
          videoId,
          ownerUserId,
        });
        streamHandle.finish('drive_error', restRes.status);
        res.end();
        return;
      }

      if (!restRes.body) {
        streamHandle.finish('drive_error', 500);
        res.end();
        return;
      }

      // @ts-expect-error - Readable.fromWeb supports Web ReadableStream
      const restStream = Readable.fromWeb(restRes.body);
      const restWatch = new Transform({
        transform(chunk, _enc, cb) {
          armIdleTimer();
          streamHandle.addBytes(chunk.length);
          cb(null, chunk);
        },
      });
      const restJitter = createJitterBuffer({
        capacityBytes: STREAM_BUFFER_BYTES,
        prebufferBytes: STREAM_PREBUFFER_BYTES,
        prebufferMaxWaitMs: STREAM_PREBUFFER_MAX_WAIT_MS,
        expectedBytes: cachePlan.end - cachedPrefixSize + 1,
      });
      await pipeline(restStream, restWatch, restJitter, res);
      streamHandle.finish('completed', cachePlan.status);
      return;
    }

    const sources = await resolveUpstreamSources(ownerUserId, videoId);
    const fetchFromSource = async (
      source: UpstreamSource,
      forceRefresh: boolean,
    ): Promise<globalThis.Response> => {
      attemptController = new AbortController();
      if (clientAbort.signal.aborted) attemptController.abort();
      if (firstByteTimer) clearTimeout(firstByteTimer);
      firstByteTimer = setTimeout(() => abortAttempt(), DRIVE_FIRST_BYTE_TIMEOUT_MS);
      const token = source.needsToken
        ? await getValidDriveAccessToken(ownerUserId, forceRefresh)
        : null;
      const headers = source.headers(token);
      if (rawRange) headers.Range = rawRange;
      return fetch(source.buildUrl(), { headers, signal: attemptController.signal });
    };

    let driveRes: globalThis.Response | null = null;
    let lastError: { status: number; statusText: string } | null = null;

    for (const source of sources) {
      try {
        let candidate = await fetchFromSource(source, false);
        if (candidate.status === 401 && source.needsToken) {
          await candidate.body?.cancel().catch(() => {});
          candidate = await fetchFromSource(source, true);
        }
        if (firstByteTimer) {
          clearTimeout(firstByteTimer);
          firstByteTimer = null;
        }
        if (candidate.ok || candidate.status === 206) {
          driveRes = candidate;
          abortReason = null;
          break;
        }
        await candidate.body?.cancel().catch(() => {});
        if (candidate.status === 429 || candidate.status >= 500) {
          const retryAfterHeader = candidate.headers.get('retry-after');
          const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 0;
          resourceGuard.reportDriveBackoff(Math.max(retryAfterMs || 0, 5000));
        }
        logger.warn('Fonte de mídia retornou erro', {
          source: source.label,
          status: candidate.status,
          videoId,
          ownerUserId,
        });
        lastError = { status: candidate.status, statusText: candidate.statusText };
      } catch (err) {
        if (firstByteTimer) {
          clearTimeout(firstByteTimer);
          firstByteTimer = null;
        }
        if (abortReason === 'client') throw err;
        logger.warn('Fonte de mídia falhou', {
          source: source.label,
          videoId,
          ownerUserId,
          error: (err as Error)?.message || String(err),
        });
        lastError = {
          status: 504,
          statusText: 'Tempo limite ao aguardar resposta do Google Drive.',
        };
      }
    }

    if (!driveRes) {
      if (abortReason === 'client') {
        streamHandle.finish('client_closed', res.statusCode);
        return;
      }
      const failure = lastError ?? { status: 502, statusText: 'Falha ao transmitir vídeo.' };
      if (!res.headersSent) {
        res.status(failure.status).json({
          error: `Google Drive API (${failure.status}): ${failure.statusText}`,
        });
      }
      streamHandle.finish(failure.status === 504 ? 'timeout' : 'drive_error', failure.status);
      return;
    }

    armIdleTimer();
    streamHandle.markFirstByte();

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
      streamHandle.finish('drive_error', 500);
      return;
    }

    // @ts-expect-error - Readable.fromWeb supports Web ReadableStream
    const nodeStream = Readable.fromWeb(driveRes.body);
    // Captura os primeiros MB para o cache de prefixo (só quando o stream começa em 0)
    const capturePrefix = !rawRange || /^bytes=0-/i.test(rawRange);
    if (capturePrefix) prefixCapture = { chunks: [], bytes: 0 };
    // Renova o timeout de inatividade a cada bloco recebido do Drive
    const idleWatch = new Transform({
      transform(chunk, _enc, cb) {
        armIdleTimer();
        streamHandle.addBytes(chunk.length);
        if (prefixCapture && prefixCapture.bytes < MEDIA_PREFIX_MAX_BYTES) {
          const remaining = MEDIA_PREFIX_MAX_BYTES - prefixCapture.bytes;
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          prefixCapture.chunks.push(Buffer.from(slice));
          prefixCapture.bytes += slice.length;
        }
        cb(null, chunk);
      },
    });
    const jitter = createJitterBuffer({
      capacityBytes: STREAM_BUFFER_BYTES,
      prebufferBytes: STREAM_PREBUFFER_BYTES,
      prebufferMaxWaitMs: STREAM_PREBUFFER_MAX_WAIT_MS,
      expectedBytes: contentLength ? Number(contentLength) : null,
    });
    await pipeline(nodeStream, idleWatch, jitter, res);
    streamHandle.finish('completed', res.statusCode);
  } catch (err: any) {
    if (abortReason === 'client') {
      streamHandle.finish('client_closed', res.statusCode);
      return;
    }

    if (abortReason === 'timeout') {
      logger.warn('Stream do Google Drive encerrado por timeout', {
        videoId,
        ownerUserId,
        stage: res.headersSent ? 'body' : 'headers',
      });
      if (!res.headersSent) {
        res.status(504).json({ error: 'Tempo limite ao aguardar resposta do Google Drive.' });
      }
      streamHandle.finish('timeout', res.headersSent ? res.statusCode : 504);
      return;
    }

    const isClientAbort =
      clientAbort.signal.aborted ||
      err?.name === 'AbortError' ||
      err?.code === 'ERR_STREAM_PREMATURE_CLOSE' ||
      err?.code === 'ECONNRESET';

    if (isClientAbort) {
      streamHandle.finish('client_closed', res.statusCode);
      return;
    }

    if (err instanceof DriveAuthError) {
      if (!res.headersSent) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      streamHandle.finish('auth_error', err.statusCode);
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
    streamHandle.finish('drive_error', res.headersSent ? res.statusCode : 502);
  } finally {
    clearTimers();
    if (prefixCapture && prefixCapture.bytes >= MIN_PREFIX_BYTES) {
      writeCachedPrefix(
        ownerUserId,
        videoId,
        Buffer.concat(prefixCapture.chunks, prefixCapture.bytes),
      ).catch(() => {});
    }
    streamHandle.finish('unknown', res.statusCode);
    resourceGuard.endStream();
    res.off('close', onResClose);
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
