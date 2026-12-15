import { Router } from 'express';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/timeline — returns video creation activity aggregated by date via v_user_timeline_daily
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const rows = ioCoordinator.dbRead('api:timeline', (_conn, stmt) =>
    stmt(
      `SELECT day AS date, video_count AS count
       FROM v_user_timeline_daily
       WHERE user_id = ?
       ORDER BY day DESC
       LIMIT 60`,
    ).all(sub) as { date: string; count: number }[],
  );

  res.json({ timeline: rows });
});

export default router;
