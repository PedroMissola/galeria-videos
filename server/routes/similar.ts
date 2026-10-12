import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { mapVideo } from '../mappers.js';

const router = Router();
router.use(requireAuth);

// GET /api/videos/:id/similar
router.get('/:id/similar', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const targetId = req.params.id;

  const target = db
    .prepare('SELECT * FROM videos WHERE user_id = ? AND id = ? LIMIT 1')
    .get(sub, targetId) as any;

  if (!target) {
    return res.status(404).json({ error: 'Video not found' });
  }

  const folderId = target.folder_id || '';
  const resolution = target.resolution_label || '';

  // Extract primary name keyword (ignoring extensions, common words)
  const cleanWord = target.name
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9áéíóúãõç]/gi, ' ')
    .split(/\s+/)
    .find((w: string) => w.length > 3) || '';

  const wordLike = cleanWord ? `%${cleanWord}%` : '___';

  const rows = db
    .prepare(
      `SELECT *,
         (CASE WHEN folder_id = ? AND folder_id != '' THEN 3 ELSE 0 END) +
         (CASE WHEN resolution_label = ? AND resolution_label != '' THEN 2 ELSE 0 END) +
         (CASE WHEN LOWER(name) LIKE ? THEN 1 ELSE 0 END) AS score
       FROM videos
       WHERE user_id = ? AND id != ?
       HAVING score > 0
       ORDER BY score DESC, modified_time DESC
       LIMIT 10`,
    )
    .all(folderId, resolution, wordLike, sub, targetId) as any[];

  res.json({
    targetId,
    similar: rows.map(mapVideo),
  });
});

export default router;
