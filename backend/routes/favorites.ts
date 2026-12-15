import { Router } from 'express';
import { bumpCatalogVersion, db } from '../database/db.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { eventBus } from '../runtime/eventBus.js';

const router = Router();
router.use(...authedMiddleware);

router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const rows = db
    .prepare('SELECT video_id FROM favorites WHERE user_id = ?')
    .all(sub) as { video_id: string }[];
  res.json({ videoIds: rows.map((r) => r.video_id) });
});

router.put('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const ids: string[] = req.body?.videoIds ?? [];
  db.transaction(() => {
    db.prepare('DELETE FROM favorites WHERE user_id = ?').run(sub);
    const ins = db.prepare('INSERT OR IGNORE INTO favorites (user_id, video_id) VALUES (?, ?)');
    for (const id of ids) {
      ins.run(sub, id);
    }
  })();
  const version = bumpCatalogVersion(sub);
  eventBus.emitToUser(sub, 'catalog:delta', { version, source: 'favorites' });
  res.json({ ok: true });
});

// POST /api/favorites/import — bulk import video IDs (ignores duplicates)
router.post('/import', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const ids: string[] = req.body?.videoIds ?? [];
  let added = 0;

  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO favorites (user_id, video_id) VALUES (?, ?)');
    for (const id of ids) {
      const info = ins.run(sub, id);
      if (info.changes > 0) added++;
    }
  })();

  const version = bumpCatalogVersion(sub);
  eventBus.emitToUser(sub, 'catalog:delta', { version, source: 'favorites' });
  res.json({ ok: true, imported: added, total: ids.length });
});

export default router;