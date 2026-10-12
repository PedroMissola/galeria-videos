import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { mapVideo } from '../mappers.js';

const router = Router();
router.use(requireAuth);

// GET /api/search?q=...&limit=20
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const q = String(req.query.q || '').trim();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));

  if (!q) {
    return res.json({ videos: [] });
  }

  const exact = q;
  const prefix = `${q}%`;
  const contains = `%${q}%`;

  const rows = db
    .prepare(
      `SELECT *,
         CASE
           WHEN LOWER(name) = LOWER(?) THEN 1
           WHEN LOWER(name) LIKE LOWER(?) THEN 2
           WHEN LOWER(name) LIKE LOWER(?) THEN 3
           WHEN LOWER(folder_name) LIKE LOWER(?) THEN 4
           WHEN LOWER(folder_path) LIKE LOWER(?) THEN 5
           ELSE 6
         END AS relevance
       FROM videos
       WHERE user_id = ?
         AND (
           LOWER(name) LIKE LOWER(?)
           OR LOWER(folder_name) LIKE LOWER(?)
           OR LOWER(folder_path) LIKE LOWER(?)
           OR LOWER(resolution_label) LIKE LOWER(?)
         )
       ORDER BY relevance ASC, modified_time DESC
       LIMIT ?`,
    )
    .all(exact, prefix, contains, contains, contains, sub, contains, contains, contains, contains, limit) as any[];

  res.json({
    videos: rows.map(mapVideo),
    query: q,
    count: rows.length,
  });
});

export default router;
