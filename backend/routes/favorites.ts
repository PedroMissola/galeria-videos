import { Router } from 'express';
import { bumpCatalogVersion } from '../database/db.js';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { eventBus } from '../runtime/eventBus.js';

const router = Router();
router.use(...authedMiddleware);

function parseVideoIdsArray(
  raw: unknown,
  maxItems = 5000,
): { ok: true; ids: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Campo "videoIds" deve ser um array de strings.' };
  }
  if (raw.length > maxItems) {
    return { ok: false, error: `Limite máximo de ${maxItems} itens excedido.` };
  }
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim() || item.length > 128) {
      return { ok: false, error: 'Todos os elementos de "videoIds" devem ser strings válidas.' };
    }
    const id = item.trim();
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return { ok: true, ids };
}

router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const rows = ioCoordinator.dbRead('favorites:get', (_conn, stmt) =>
    stmt('SELECT video_id FROM favorites WHERE user_id = ?').all(sub) as { video_id: string }[],
  );
  res.json({ videoIds: rows.map((r) => r.video_id) });
});

router.put('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const parsed = parseVideoIdsArray(req.body?.videoIds ?? []);
  if (!parsed.ok) {
    return res.status(400).json({ error: parsed.error });
  }

  ioCoordinator.writeImmediateSync('favorites:put', (_writer, stmt) => {
    stmt('DELETE FROM favorites WHERE user_id = ?').run(sub);
    const ins = stmt(
      `INSERT OR IGNORE INTO favorites (user_id, video_id)
       SELECT ?, id FROM videos WHERE user_id = ? AND id = ?`,
    );
    for (const id of parsed.ids) {
      ins.run(sub, sub, id);
    }
  });
  const version = bumpCatalogVersion(sub);
  eventBus.emitToUser(sub, 'catalog:delta', { version, source: 'favorites' });
  res.json({ ok: true });
});

// POST /api/favorites/import — bulk import video IDs (ignores duplicates & non-owned videos)
router.post('/import', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const parsed = parseVideoIdsArray(req.body?.videoIds);
  if (!parsed.ok) {
    return res.status(400).json({ error: parsed.error });
  }

  const added = ioCoordinator.writeImmediateSync('favorites:import', (_writer, stmt) => {
    let count = 0;
    const ins = stmt(
      `INSERT OR IGNORE INTO favorites (user_id, video_id)
       SELECT ?, id FROM videos WHERE user_id = ? AND id = ?`,
    );
    for (const id of parsed.ids) {
      const info = ins.run(sub, sub, id);
      if (info.changes > 0) count++;
    }
    return count;
  });

  const version = bumpCatalogVersion(sub);
  eventBus.emitToUser(sub, 'catalog:delta', { version, source: 'favorites' });
  res.json({ ok: true, imported: added, total: parsed.ids.length });
});

export default router;
