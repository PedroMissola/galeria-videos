import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { formatBytes, formatDuration } from '../mappers.js';

const router = Router();
router.use(requireAuth);

// GET /api/stats — aggregated catalog statistics calculated directly in SQLite
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(size_bytes), 0) AS total_bytes,
         COALESCE(SUM(duration_seconds), 0) AS total_seconds,
         COALESCE(SUM(CASE WHEN is_ultrawide = 1 THEN 1 ELSE 0 END), 0) AS ultrawide,
         COALESCE(SUM(CASE WHEN is_4k = 1 THEN 1 ELSE 0 END), 0) AS uhd_4k,
         COALESCE(SUM(CASE WHEN is_1440p = 1 THEN 1 ELSE 0 END), 0) AS qhd,
         COALESCE(SUM(CASE WHEN is_1080p = 1 THEN 1 ELSE 0 END), 0) AS fhd,
         COALESCE(SUM(CASE WHEN is_720p = 1 THEN 1 ELSE 0 END), 0) AS hd,
         COALESCE(SUM(CASE WHEN is_vertical = 1 THEN 1 ELSE 0 END), 0) AS vertical
       FROM videos
       WHERE user_id = ?`,
    )
    .get(sub) as any;

  const totalBytes = Number(row.total_bytes || 0);
  const totalSeconds = Number(row.total_seconds || 0);

  res.json({
    total: Number(row.total || 0),
    totalBytes,
    totalSizeFormatted: formatBytes(totalBytes),
    totalSeconds,
    totalDurationFormatted: formatDuration(totalSeconds),
    categories: {
      ultrawide: Number(row.ultrawide || 0),
      uhd_4k: Number(row.uhd_4k || 0),
      qhd: Number(row.qhd || 0),
      fhd: Number(row.fhd || 0),
      hd: Number(row.hd || 0),
      vertical: Number(row.vertical || 0),
    },
  });
});

export default router;
