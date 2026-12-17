import { Router } from 'express';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { mapVideo } from '../database/mappers.js';
import { buildFtsQuery } from '../services/catalogService.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/search?q=...&limit=20 — backed by SQLite FTS5
router.get('/', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q || '').trim();
  const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 20;
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 20;

  if (!q) {
    return res.json({ videos: [], query: q, count: 0 });
  }

  const ftsQuery = buildFtsQuery(q);
  if (!ftsQuery) {
    return res.json({ videos: [], query: q, count: 0 });
  }

  const rows = ioCoordinator.dbRead('api:search', (_conn, stmt) =>
    stmt(
      `SELECT v.*,
              CASE WHEN f.video_id IS NOT NULL THEN 1 ELSE 0 END AS is_favorite
       FROM videos v
       JOIN videos_fts fts ON fts.rowid = v.rowid
       LEFT JOIN favorites f ON f.user_id = v.user_id AND f.video_id = v.id
       WHERE v.user_id = ?
         AND COALESCE(v.media_status, 'valid') = 'valid'
         AND videos_fts MATCH ?
       ORDER BY bm25(videos_fts, 10.0, 8.0, 6.0, 5.0, 3.0, 2.0, 2.0, 1.0) ASC,
                COALESCE(v.created_time, v.modified_time) DESC
       LIMIT ?`,
    ).all(userId, ftsQuery, limit) as any[],
  );

  res.json({
    videos: rows.map(mapVideo),
    query: q,
    count: rows.length,
  });
});

export default router;
