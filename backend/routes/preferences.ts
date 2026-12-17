import { Router } from 'express';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';

const router = Router();
router.use(...authedMiddleware);

const VALID_DENSITIES = new Set(['compact', 'normal', 'large']);

router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const row = ioCoordinator.dbRead('preferences:get', (_conn, stmt) =>
    stmt('SELECT items_per_page, density FROM preferences WHERE user_id = ?').get(sub) as
      | { items_per_page: number; density: string }
      | undefined,
  );
  res.json(row ? { itemsPerPage: row.items_per_page, density: row.density } : null);
});

router.put('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  if (
    req.body !== undefined &&
    (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body))
  ) {
    return res.status(400).json({ error: 'Payload inválido.' });
  }

  const raw = (req.body ?? {}) as Record<string, unknown>;
  const itemsPerPage = raw.itemsPerPage === undefined ? 20 : Number(raw.itemsPerPage);
  const density = raw.density === undefined ? 'normal' : raw.density;

  if (!Number.isInteger(itemsPerPage) || itemsPerPage < 10 || itemsPerPage > 200) {
    return res.status(400).json({ error: 'itemsPerPage deve ser um inteiro entre 10 e 200.' });
  }
  if (typeof density !== 'string' || !VALID_DENSITIES.has(density)) {
    return res.status(400).json({ error: 'density deve ser compact, normal ou large.' });
  }

  ioCoordinator.writeImmediateSync('preferences:put', (_writer, stmt) => {
    stmt(
      `INSERT INTO preferences (user_id, items_per_page, density, updated_at)
       VALUES (?, ?, ?, unixepoch())
       ON CONFLICT(user_id) DO UPDATE SET
         items_per_page = excluded.items_per_page,
         density        = excluded.density,
         updated_at     = unixepoch()`,
    ).run(sub, itemsPerPage, density);
  });
  res.json({ ok: true });
});

export default router;
