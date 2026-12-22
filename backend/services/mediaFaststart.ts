import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger.js';
import { MEDIA_FASTSTART_DIR } from '../config/paths.js';
import { getValidDriveAccessToken } from './driveAuth.js';
import { resourceGuard } from '../runtime/resourceGuard.js';

function mb(raw: unknown, fallbackMb: number): number {
  const n = Number(raw);
  return (Number.isFinite(n) && n > 0 ? n : fallbackMb) * 1024 * 1024;
}

// Tamanho máximo de um arquivo que vale a pena remuxar (o remux baixa o vídeo inteiro para disco)
export const FASTSTART_MAX_FILE_BYTES = mb(process.env.MEDIA_FASTSTART_MAX_MB, 2048);
// Teto total dos arquivos remuxados em disco (LRU por mtime)
const FASTSTART_MAX_TOTAL_BYTES = mb(process.env.MEDIA_FASTSTART_MAX_TOTAL_MB, 2048);
// Só inicia o remux quando há poucas transmissões ativas (o ffmpeg usa disco e rede)
const MAX_ACTIVE_STREAMS_TO_REMUX = (() => {
  const raw = Number(process.env.MEDIA_FASTSTART_MAX_ACTIVE_STREAMS);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 1;
})();
const REMUX_TIMEOUT_MS = (() => {
  const raw = Number(process.env.MEDIA_FASTSTART_TIMEOUT_MIN);
  return (Number.isFinite(raw) && raw > 0 ? raw : 30) * 60_000;
})();
const PROBE_BYTES = 512 * 1024;
const RETRY_IDLE_MS = 15_000;
const MAX_QUEUE = 50;

interface RemuxJob {
  key: string;
  ownerUserId: string;
  videoId: string;
  sizeBytes: number;
}

const queue: RemuxJob[] = [];
const queuedKeys = new Set<string>();
let runningKey: string | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let ffmpegMissing = false;
const counters = { completed: 0, failed: 0, skipped: 0, bytesWritten: 0 };

function videoKey(ownerUserId: string, videoId: string): string {
  return crypto.createHash('sha1').update(`${ownerUserId}:${videoId}`).digest('hex');
}

export function faststartPath(ownerUserId: string, videoId: string): string {
  return path.join(MEDIA_FASTSTART_DIR, `${videoKey(ownerUserId, videoId)}.mp4`);
}

export async function getFaststartSize(ownerUserId: string, videoId: string): Promise<number> {
  try {
    const st = await fsp.stat(faststartPath(ownerUserId, videoId));
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

/** Lê a ordem dos átomos de topo do MP4 a partir do início do arquivo. */
function scanTopLevelBoxes(buf: Buffer): string[] {
  const types: string[] = [];
  let offset = 0;
  while (offset + 8 <= buf.length && types.length < 32) {
    let size = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    let header = 8;

    if (size === 1) {
      if (offset + 16 > buf.length) break;
      const big = buf.readBigUInt64BE(offset + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(big);
      header = 16;
    } else if (size === 0) {
      types.push(type);
      break;
    }

    if (size < header) break;
    types.push(type);
    offset += size;
  }
  return types;
}

/**
 * true = moov depois do mdat (precisa de faststart)
 * false = moov já está no início
 * null = não foi possível decidir
 */
async function probeNeedsFaststart(
  videoId: string,
  token: string,
): Promise<boolean | null> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    videoId,
  )}?alt=media&supportsAllDrives=true`;
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Range: `bytes=0-${PROBE_BYTES - 1}`,
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const types = scanTopLevelBoxes(buf);
    const moovIdx = types.indexOf('moov');
    const mdatIdx = types.indexOf('mdat');
    if (moovIdx >= 0 && (mdatIdx < 0 || moovIdx < mdatIdx)) return false;
    if (mdatIdx >= 0) return true;
    return null;
  } catch {
    return null;
  }
}

function runFfmpeg(job: RemuxJob, token: string, outPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      job.videoId,
    )}?alt=media&supportsAllDrives=true`;
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-headers',
      `Authorization: Bearer ${token}\r\n`,
      '-i',
      url,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
      outPath,
    ];

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch {
      resolve(false);
      return;
    }

    let stderr = '';
    child.stderr?.on('data', (d) => {
      if (stderr.length < 2000) stderr += String(d);
    });

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, REMUX_TIMEOUT_MS);
    timer.unref?.();

    child.on('error', (err: any) => {
      clearTimeout(timer);
      if (err?.code === 'ENOENT') {
        ffmpegMissing = true;
        logger.warn('ffmpeg indisponível no ambiente; remux faststart desativado');
      }
      resolve(false);
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        logger.warn('ffmpeg saiu com erro no remux faststart', {
          code,
          videoId: job.videoId,
          stderr: stderr.trim().slice(0, 400),
        });
      }
      resolve(code === 0);
    });
  });
}

async function pruneFaststartCache(): Promise<number> {
  const entries = await fsp.readdir(MEDIA_FASTSTART_DIR).catch(() => [] as string[]);
  const files = entries.filter((n) => n.endsWith('.mp4'));

  const stats = await Promise.all(
    files.map(async (name) => {
      const full = path.join(MEDIA_FASTSTART_DIR, name);
      const st = await fsp.stat(full).catch(() => null);
      return st ? { full, size: st.size, mtimeMs: st.mtimeMs } : null;
    }),
  );

  const valid = stats.filter(
    (s): s is { full: string; size: number; mtimeMs: number } => Boolean(s),
  );
  let total = valid.reduce((acc, f) => acc + f.size, 0);
  if (total <= FASTSTART_MAX_TOTAL_BYTES) return 0;

  valid.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let removed = 0;
  for (const file of valid) {
    if (total <= FASTSTART_MAX_TOTAL_BYTES) break;
    await fsp.unlink(file.full).catch(() => {});
    total -= file.size;
    removed += 1;
  }
  return removed;
}

async function runJob(job: RemuxJob): Promise<void> {
  const target = faststartPath(job.ownerUserId, job.videoId);
  try {
    if ((await getFaststartSize(job.ownerUserId, job.videoId)) > 0) {
      counters.skipped += 1;
      return;
    }

    const token = await getValidDriveAccessToken(job.ownerUserId, false);
    const needs = await probeNeedsFaststart(job.videoId, token);
    if (needs !== true) {
      counters.skipped += 1;
      return;
    }

    await fsp.mkdir(MEDIA_FASTSTART_DIR, { recursive: true });
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;

    let ok = await runFfmpeg(job, token, tmp);
    if (!ok) {
      // Pode ter sido token expirado no meio de um arquivo grande: tenta uma vez com token novo
      await fsp.unlink(tmp).catch(() => {});
      try {
        const freshToken = await getValidDriveAccessToken(job.ownerUserId, true);
        ok = await runFfmpeg(job, freshToken, tmp);
      } catch {
        ok = false;
      }
    }

    if (!ok) {
      await fsp.unlink(tmp).catch(() => {});
      counters.failed += 1;
      logger.warn('Remux faststart falhou', { videoId: job.videoId });
      return;
    }

    await fsp.rename(tmp, target);
    const st = await fsp.stat(target).catch(() => null);
    counters.completed += 1;
    counters.bytesWritten += st?.size ?? 0;
    logger.info('Remux faststart concluído', { videoId: job.videoId, bytes: st?.size ?? 0 });
    await pruneFaststartCache().catch(() => {});
  } catch (err) {
    counters.failed += 1;
    logger.warn('Erro no remux faststart', {
      videoId: job.videoId,
      error: (err as Error).message,
    });
  } finally {
    queuedKeys.delete(job.key);
    runningKey = null;
    setImmediate(() => pump());
  }
}

function pump(): void {
  if (runningKey || queue.length === 0) return;

  if (resourceGuard.getActiveStreams() > MAX_ACTIVE_STREAMS_TO_REMUX) {
    if (!idleTimer) {
      idleTimer = setTimeout(() => {
        idleTimer = null;
        pump();
      }, RETRY_IDLE_MS);
      idleTimer.unref?.();
    }
    return;
  }

  const job = queue.shift();
  if (!job) return;
  runningKey = job.key;
  void runJob(job);
}

/** Enfileira o remux faststart de um vídeo (idempotente; ignora arquivos grandes demais). */
export function maybeEnqueueFaststart(opts: {
  ownerUserId: string;
  videoId: string;
  sizeBytes: number;
}): void {
  if (ffmpegMissing) return;
  const { ownerUserId, videoId, sizeBytes } = opts;
  if (!sizeBytes || sizeBytes > FASTSTART_MAX_FILE_BYTES) return;

  const key = videoKey(ownerUserId, videoId);
  if (queuedKeys.has(key) || runningKey === key) return;
  if (queue.length >= MAX_QUEUE) return;

  queuedKeys.add(key);
  queue.push({ key, ownerUserId, videoId, sizeBytes });
  setImmediate(() => pump());
}

export async function getFaststartStats(): Promise<{
  entries: number;
  totalBytes: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  queued: number;
  running: boolean;
  completed: number;
  failed: number;
  skipped: number;
  ffmpegAvailable: boolean;
}> {
  const entries = await fsp.readdir(MEDIA_FASTSTART_DIR).catch(() => [] as string[]);
  const files = entries.filter((n) => n.endsWith('.mp4'));

  let totalBytes = 0;
  for (const name of files) {
    const st = await fsp.stat(path.join(MEDIA_FASTSTART_DIR, name)).catch(() => null);
    if (st) totalBytes += st.size;
  }

  return {
    entries: files.length,
    totalBytes,
    maxFileBytes: FASTSTART_MAX_FILE_BYTES,
    maxTotalBytes: FASTSTART_MAX_TOTAL_BYTES,
    queued: queue.length,
    running: runningKey !== null,
    completed: counters.completed,
    failed: counters.failed,
    skipped: counters.skipped,
    ffmpegAvailable: !ffmpegMissing,
  };
}
