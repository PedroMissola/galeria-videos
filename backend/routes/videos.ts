import crypto from 'node:crypto';
import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import {
  autocompleteCatalog,
  getSimilarVideos,
  queryCatalog,
  type GroupByOption,
} from '../services/catalogService.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/videos — server-side FTS5 search, filtering, sorting, grouping, facets & pagination
router.get('/', (req: AuthedRequest, res) => {
  const userId = req.user!.id;

  const result = queryCatalog(userId, {
    q: req.query.q ? String(req.query.q) : undefined,
    format: req.query.format ? String(req.query.format) : undefined,
    aspectRatio: req.query.aspectRatio ? String(req.query.aspectRatio) : undefined,
    folderId: req.query.folderId ? String(req.query.folderId) : undefined,
    tag: req.query.tag ? String(req.query.tag) : undefined,
    favorites: req.query.favorites === 'true' || req.query.favorites === '1',
    sort: req.query.sort ? String(req.query.sort) : undefined,
    groupBy: (req.query.groupBy ? String(req.query.groupBy) : 'none') as GroupByOption,
    page: req.query.page ? Number(req.query.page) : 1,
    limit: req.query.limit ? Number(req.query.limit) : 20,
    groupPreviewLimit: req.query.groupPreviewLimit ? Number(req.query.groupPreviewLimit) : 12,
  });

  const etag = `"cat-${crypto
    .createHash('sha1')
    .update(
      JSON.stringify([
        userId,
        result.summary.lastSyncTime,
        result.summary.favoritesCount,
        result.pagination.page,
        result.pagination.totalItems,
        req.originalUrl,
      ]),
    )
    .digest('hex')
    .slice(0, 16)}"`;

  if (req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }

  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, no-cache');
  res.json(result);
});

// GET /api/videos/autocomplete?q=...
router.get('/autocomplete', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q || '');
  res.json({ suggestions: autocompleteCatalog(userId, q) });
});

// GET /api/videos/:id/similar
router.get('/:id/similar', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const similar = getSimilarVideos(userId, req.params.id);
  if (!similar) {
    return res.status(404).json({ error: 'Video not found' });
  }
  res.json({ targetId: req.params.id, similar });
});

export default router;
