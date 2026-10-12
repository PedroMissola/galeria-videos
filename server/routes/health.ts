import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';

const router = Router();

// GET /api/health — shallow health check
router.get('/', (_req, res) => {
  res.json({ ok: true, uptime: Math.floor(process.uptime()) });
});

// GET /api/health/deep — deep health check with DB metrics and latency
router.get('/deep', async (_req, res) => {
  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), '.data');
  const dbPath = path.join(dataDir, 'gallery.db');
  const walPath = path.join(dataDir, 'gallery.db-wal');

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

  res.json({
    ok: dbOk && driveOk,
    db: { ok: dbOk, sizeBytes, walSizeBytes },
    drive: { ok: driveOk, latencyMs },
    uptime: Math.floor(process.uptime()),
    version: '1.0.0',
  });
});

export default router;
