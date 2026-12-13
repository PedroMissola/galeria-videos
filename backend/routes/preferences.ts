import { Router } from 'express';
import { db } from '../database/db.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';

const router = Router();
router.use(...authedMiddleware);

router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const row = db
    .prepare('SELECT items_per_page, density FROM preferences WHERE user_id = ?')
    .get(sub) as { items_per_page: number; density: string } | undefined;
  res.json(row ? { itemsPerPage: row.items_per_page, density: row.density } : null);
});

router.put('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const { itemsPerPage = 20, density = 'normal' } = req.body ?? {};
  db.prepare(
    `INSERT INTO preferences (user_id, items_per_page, density, updated_at)
     VALUES (?, ?, ?, unixepoch())
     ON CONFLICT(user_id) DO UPDATE SET
       items_per_page = excluded.items_per_page,
       density        = excluded.density,
       updated_at     = unixepoch()`,
  ).run(sub, itemsPerPage, density);
  res.json({ ok: true });
});

export default router;