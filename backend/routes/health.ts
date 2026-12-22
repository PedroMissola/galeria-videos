import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router, type NextFunction, type Response } from 'express';
import { requireAdmin, requireAuth, type AuthedRequest } from '../auth/auth.js';
import { DB_PATH, DB_WAL_PATH } from '../config/paths.js';
import { db } from '../database/db.js';
import { getDatabaseHealthSnapshot } from '../database/enterpriseSchema.js';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { userRateLimit } from '../middlewares/rateLimit.js';
import { resourceGuard } from '../runtime/resourceGuard.js';
import { streamMetrics } from '../runtime/streamMetrics.js';
import {
  MAX_CONCURRENT_MEDIA_STREAMS,
  STREAM_BUFFER_BYTES,
  STREAM_PREBUFFER_BYTES,
} from '../services/mediaService.js';
import { getMediaCacheStats } from '../services/mediaPrefixCache.js';
import { getFaststartStats } from '../services/mediaFaststart.js';
import { getHlsStats } from '../services/mediaHls.js';
import { getMirrorStats } from '../services/mediaMirror.js';
import { mediaWorkerHost } from '../runtime/mediaWorkerHost.js';

const router = Router();

function extractHealthToken(req: AuthedRequest): string {
  const headerToken = req.headers['x-health-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function requireHealthDeepAccess(req: AuthedRequest, res: Response, next: NextFunction) {
  const configuredToken = process.env.HEALTH_CHECK_TOKEN?.trim();
  const providedToken = extractHealthToken(req);

  if (configuredToken && providedToken) {
    const a = Buffer.from(providedToken);
    const b = Buffer.from(configuredToken);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return next();
    }
    return res.status(403).json({ error: 'Token de health check inválido.', code: 'FORBIDDEN' });
  }

  return requireAuth(req, res, () => {
    userRateLimit(req, res, () => {
      requireAdmin(req, res, next);
    });
  });
}

// GET /api/health — shallow health check
router.get('/', (_req, res) => {
  res.json({ ok: true, uptime: Math.floor(process.uptime()) });
});

// GET /api/health/deep — deep health check with DB metrics and latency (admin or dedicated token)
router.get('/deep', requireHealthDeepAccess, async (_req, res) => {
  const dbPath = DB_PATH;
  const walPath = DB_WAL_PATH;

  let dbOk = false;
  let sizeBytes = 0;
  let walSizeBytes = 0;

  try {
    const test = db.prepare('SELECT 1 AS alive').get() as { alive: number };
    dbOk = test?.alive === 1;
    if (fs.existsSync(dbPath)) sizeBytes = fs.statSync(dbPath).size;
    if (fs.existsSync(walPath)) walSizeBytes = fs.statSync(walPath).size;
  } catch {
    dbOk = false;
  }

  // Google connectivity check
  let driveOk = false;
  let latencyMs = 0;
  const start = Date.now();
  try {
    const gRes = await fetch('https://www.googleapis.com/generate_204', {
      signal: AbortSignal.timeout(3000),
    });
    driveOk = gRes.ok || gRes.status === 204;
    latencyMs = Date.now() - start;
  } catch {
    driveOk = false;
    latencyMs = Date.now() - start;
  }

  let snapshot: ReturnType<typeof getDatabaseHealthSnapshot> | null = null;
  if (dbOk) {
    try {
      snapshot = getDatabaseHealthSnapshot(
        db,
        ioCoordinator.getMetrics(),
        resourceGuard.getWalSizeMB(),
      );
    } catch {}
  }

  const workerStats = await mediaWorkerHost.getStats().catch(() => null);

  res.json({
    ok: dbOk && driveOk,
    db: { ok: dbOk, sizeBytes, walSizeBytes, snapshot },
    drive: { ok: driveOk, latencyMs },
    streams: workerStats?.streams ?? {
      ...streamMetrics.getSnapshot(),
      limits: {
        maxConcurrent: MAX_CONCURRENT_MEDIA_STREAMS,
        driveBackoffRemainingMs: resourceGuard.getDriveBackoffRemainingMs(),
        bufferBytes: STREAM_BUFFER_BYTES,
        prebufferBytes: STREAM_PREBUFFER_BYTES,
      },
    },
    mediaCache: workerStats?.mediaCache ?? (await getMediaCacheStats().catch(() => null)),
    faststart: workerStats?.faststart ?? (await getFaststartStats().catch(() => null)),
    rebuffer: streamMetrics.getRebufferSnapshot(),
    hls: await getHlsStats().catch(() => null),
    mirror: getMirrorStats(),
    mediaWorker: { ready: mediaWorkerHost.isReady(), port: mediaWorkerHost.getPort() },
    uptime: Math.floor(process.uptime()),
    version: '1.0.0',
  });
});

export default router;
