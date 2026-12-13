import { Router } from 'express';
import { db } from '../database/db.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/timeline — returns video creation activity aggregated by date
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const rows = db
    .prepare(
      `SELECT
         SUBSTR(created_time, 1, 10) AS date,
         COUNT(*) AS count
       FROM videos
       WHERE user_id = ? AND created_time IS NOT NULL AND created_time != ''
       GROUP BY date
       ORDER BY date DESC
       LIMIT 60`,
    )
    .all(sub) as { date: string; count: number }[];

  res.json({ timeline: rows });
});

export default router;
