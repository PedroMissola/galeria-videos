import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger.js';
import { MEDIA_HLS_DIR } from '../config/paths.js';
import { getValidDriveAccessToken } from './driveAuth.js';

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

// Duração de cada segmento .ts (o player só começa depois do primeiro segmento pronto)
export const HLS_SEGMENT_SECONDS = Math.floor(envNumber('MEDIA_HLS_SEGMENT_SECONDS', 6));
// Acima deste tamanho a segmentação sob demanda (que baixa o arquivo inteiro) não vale a pena
export const HLS_MAX_FILE_BYTES = envNumber('MEDIA_HLS_MAX_FILE_MB', 2048) * 1024 * 1024;
const HLS_MAX_TOTAL_BYTES = envNumber('MEDIA_HLS_MAX_TOTAL_MB', 2048) * 1024 * 1024;
const HLS_TIMEOUT_MS = envNumber('MEDIA_HLS_TIMEOUT_MIN', 30) * 60_000;
const HLS_FIRST_SEGMENT_WAIT_MS = envNumber('MEDIA_HLS_FIRST_SEGMENT_WAIT_MS', 20_000);
const HLS_MAX_CONCURRENT_JOBS = 1;
const HLS_MAX_QUEUE = 50;
const FAILED_COOLDOWN_MS = 5 * 60_000;
const SEGMENT_NAME_RE = /^seg-\d{5}\.ts$/;
const DONE_MARKER = '.done';

interface HlsJob {
  key: string;
  ownerUserId: string;
  videoId: string;
}

const queue: HlsJob[] = [];
const queuedKeys = new Set<string>();
const runningKeys = new Set<string>();
const failedAt = new Map<string, number>();
let activeJobs = 0;
let ffmpegMissing = false;
const counters = { completed: 0, failed: 0, segments: 0 };

function keyOf(ownerUserId: string, videoId: string): string {
  return crypto.createHash('sha1').update(`${ownerUserId}:${videoId}`).digest('hex');
}

export function hlsDir(ownerUserId: string, videoId: string): string {
  return path.join(MEDIA_HLS_DIR, keyOf(ownerUserId, videoId));
}

export function hlsPlaylistPath(ownerUserId: string, videoId: string): string {
  return path.join(hlsDir(ownerUserId, videoId), 'index.m3u8');
}

export function hlsSegmentPath(
  ownerUserId: string,
  videoId: string,
  segment: string,
): string | null {
  if (!SEGMENT_NAME_RE.test(segment)) return null;
  return path.join(hlsDir(ownerUserId, videoId), segment);
}

function isDone(ownerUserId: string, videoId: string): boolean {
  return fs.existsSync(path.join(hlsDir(ownerUserId, videoId), DONE_MARKER));
}

function driveUrlFor(videoId: string): string {
  return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    videoId,
  )}?alt=media&supportsAllDrives=true`;
}

function runFfmpeg(job: HlsJob, token: string, dir: string): Promise<boolean> {
  return new Promise((resolve) => {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-headers',
      `Authorization: Bearer ${token}\r\n`,
      '-i',
      driveUrlFor(job.videoId),
      '-c',
      'copy',
      '-f',
      'hls',
      '-hls_time',
      String(HLS_SEGMENT_SECONDS),
      '-hls_list_size',
      '0',
      '-hls_playlist_type',
      'event',
      '-hls_segment_filename',
      path.join(dir, 'seg-%05d.ts'),
      path.join(dir, 'index.m3u8'),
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

    const timer = setTimeout(() => child.kill('SIGKILL'), HLS_TIMEOUT_MS);
    timer.unref?.();

    child.on('error', (err: any) => {
      clearTimeout(timer);
      if (err?.code === 'ENOENT') {
        ffmpegMissing = true;
        logger.warn('ffmpeg indisponível no ambiente; segmentação HLS desativada');
      }
      resolve(false);
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        logger.warn('ffmpeg saiu com erro ao segmentar HLS', {
          code,
          videoId: job.videoId,
          stderr: stderr.trim().slice(0, 400),
        });
      }
      resolve(code === 0);
    });
  });
}

async function resetDir(dir: string): Promise<void> {
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  await fsp.mkdir(dir, { recursive: true });
}

async function pruneHlsCache(): Promise<number> {
  const entries = await fsp.readdir(MEDIA_HLS_DIR).catch(() => [] as string[]);
  const dirs = await Promise.all(
    entries.map(async (name) => {
      const full = path.join(MEDIA_HLS_DIR, name);
      const st = await fsp.stat(full).catch(() => null);
      if (!st || !st.isDirectory()) return null;
      let size = 0;
      const files = await fsp.readdir(full).catch(() => [] as string[]);
      for (const f of files) {
        const fst = await fsp.stat(path.join(full, f)).catch(() => null);
        if (fst) size += fst.size;
      }
      return { full, size, mtimeMs: st.mtimeMs };
    }),
  );

  const valid = dirs.filter(
    (d): d is { full: string; size: number; mtimeMs: number } => Boolean(d),
  );
  let total = valid.reduce((acc, d) => acc + d.size, 0);
  if (total <= HLS_MAX_TOTAL_BYTES) return 0;

  valid.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let removed = 0;
  for (const d of valid) {
    if (total <= HLS_MAX_TOTAL_BYTES) break;
    await fsp.rm(d.full, { recursive: true, force: true }).catch(() => {});
    total -= d.size;
    removed += 1;
  }
  return removed;
}

async function runJob(job: HlsJob): Promise<void> {
  const dir = hlsDir(job.ownerUserId, job.videoId);
  try {
    if (isDone(job.ownerUserId, job.videoId)) return;

    await resetDir(dir);

    let token = await getValidDriveAccessToken(job.ownerUserId, false);
    let ok = await runFfmpeg(job, token, dir);

    if (!ok) {
      // Token pode ter expirado no meio de um arquivo grande: tenta uma vez com token novo
      await resetDir(dir);
      try {
        token = await getValidDriveAccessToken(job.ownerUserId, true);
        ok = await runFfmpeg(job, token, dir);
      } catch {
        ok = false;
      }
    }

    if (!ok) {
      // Sem playlist válida: o player cai para o stream direto
      await fsp.rm(path.join(dir, 'index.m3u8'), { force: true }).catch(() => {});
      failedAt.set(job.key, Date.now());
      counters.failed += 1;
      logger.warn('Segmentação HLS falhou', { videoId: job.videoId });
      return;
    }

    await fsp.writeFile(path.join(dir, DONE_MARKER), String(Date.now()));
    counters.completed += 1;
    const segments = (await fsp.readdir(dir).catch(() => [] as string[])).filter((n) =>
      SEGMENT_NAME_RE.test(n),
    ).length;
    counters.segments += segments;
    logger.info('Segmentação HLS concluída', { videoId: job.videoId, segments });
    await pruneHlsCache().catch(() => {});
  } catch (err) {
    failedAt.set(job.key, Date.now());
    counters.failed += 1;
    logger.warn('Erro na segmentação HLS', {
      videoId: job.videoId,
      error: (err as Error).message,
    });
  } finally {
    queuedKeys.delete(job.key);
    runningKeys.delete(job.key);
    activeJobs = Math.max(0, activeJobs - 1);
    setImmediate(() => pump());
  }
}

function pump(): void {
  while (activeJobs < HLS_MAX_CONCURRENT_JOBS && queue.length > 0) {
    const job = queue.shift();
    if (!job) return;
    if (runningKeys.has(job.key)) continue;
    runningKeys.add(job.key);
    activeJobs += 1;
    void runJob(job);
  }
}

/** Enfileira a segmentação HLS de um vídeo (idempotente). */
export function ensureHls(opts: {
  ownerUserId: string;
  videoId: string;
  sizeBytes?: number;
}): void {
  if (ffmpegMissing) return;

  const { ownerUserId, videoId } = opts;
  if (opts.sizeBytes && opts.sizeBytes > HLS_MAX_FILE_BYTES) return;

  const key = keyOf(ownerUserId, videoId);
  if (runningKeys.has(key) || queuedKeys.has(key) || isDone(ownerUserId, videoId)) return;

  const lastFailure = failedAt.get(key);
  if (lastFailure && Date.now() - lastFailure < FAILED_COOLDOWN_MS) return;
  if (queue.length >= HLS_MAX_QUEUE) return;

  queuedKeys.add(key);
  queue.push({ key, ownerUserId, videoId });
  setImmediate(() => pump());
}

function playlistHasSegments(playlistPath: string): boolean {
  try {
    const text = fs.readFileSync(playlistPath, 'utf8');
    return /\.ts\b/.test(text);
  } catch {
    return false;
  }
}

/** Espera a playlist existir com pelo menos um segmento pronto. */
export async function waitForHlsPlaylist(
  ownerUserId: string,
  videoId: string,
  timeoutMs = HLS_FIRST_SEGMENT_WAIT_MS,
): Promise<boolean> {
  const playlist = hlsPlaylistPath(ownerUserId, videoId);
  const key = keyOf(ownerUserId, videoId);
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (playlistHasSegments(playlist)) return true;

    const lastFailure = failedAt.get(key);
    if (lastFailure && Date.now() - lastFailure < FAILED_COOLDOWN_MS) return false;

    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  return playlistHasSegments(playlist);
}

export async function getHlsStats(): Promise<{
  entries: number;
  segments: number;
  totalBytes: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  segmentSeconds: number;
  queued: number;
  running: number;
  completed: number;
  failed: number;
  ffmpegAvailable: boolean;
}> {
  const entries = await fsp.readdir(MEDIA_HLS_DIR).catch(() => [] as string[]);
  let totalBytes = 0;
  let segments = 0;

  for (const name of entries) {
    const full = path.join(MEDIA_HLS_DIR, name);
    const files = await fsp.readdir(full).catch(() => [] as string[]);
    for (const f of files) {
      const st = await fsp.stat(path.join(full, f)).catch(() => null);
      if (st) totalBytes += st.size;
      if (SEGMENT_NAME_RE.test(f)) segments += 1;
    }
  }

  return {
    entries: entries.length,
    segments,
    totalBytes,
    maxFileBytes: HLS_MAX_FILE_BYTES,
    maxTotalBytes: HLS_MAX_TOTAL_BYTES,
    segmentSeconds: HLS_SEGMENT_SECONDS,
    queued: queue.length,
    running: activeJobs,
    completed: counters.completed,
    failed: counters.failed,
    ffmpegAvailable: !ffmpegMissing,
  };
}
