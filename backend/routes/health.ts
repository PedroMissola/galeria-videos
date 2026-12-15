import { Router } from 'express';
import fs from 'node:fs';
import { DB_PATH, DB_WAL_PATH } from '../config/paths.js';
import { db } from '../database/db.js';
import { getDatabaseHealthSnapshot } from '../database/enterpriseSchema.js';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { resourceGuard } from '../runtime/resourceGuard.js';

const router = Router();

// GET /api/health — shallow health check
router.get('/', (_req, res) => {
  res.json({ ok: true, uptime: Math.floor(process.uptime()) });
});

// GET /api/health/deep — deep health check with DB metrics and latency
router.get('/deep', async (_req, res) => {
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

  res.json({
    ok: dbOk && driveOk,
    db: { ok: dbOk, sizeBytes, walSizeBytes, snapshot },
    drive: { ok: driveOk, latencyMs },
    uptime: Math.floor(process.uptime()),
    version: '1.0.0',
  });
});

export default router;
