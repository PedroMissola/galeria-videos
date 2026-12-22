import crypto from 'node:crypto';
import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { getCatalogVersion } from '../database/db.js';
import { jobOrchestrator } from '../runtime/jobOrchestrator.js';
import { isThumbnailCached } from '../services/mediaService.js';
import {
  autocompleteCatalog,
  getSimilarVideos,
  queryCatalog,
  type GroupByOption,
} from '../services/catalogService.js';

const router = Router();
// Versão da lógica de consulta do catálogo: mudar aqui invalida o ETag guardado no navegador.
const CATALOG_QUERY_LOGIC_VERSION = 3;
router.use(...authedMiddleware);

// GET /api/videos — server-side FTS5 search, filtering, sorting, grouping, facets & pagination
router.get('/', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const catalogVersion = getCatalogVersion(userId);
  const queryHash = crypto
    .createHash('sha1')
    .update(`${CATALOG_QUERY_LOGIC_VERSION}:${userId}:${req.originalUrl}`)
    .digest('hex')
    .slice(0, 12);
  const etag = `W/"v${catalogVersion}-${queryHash}"`;

  if (req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }

  const result = queryCatalog(userId, {
    q: req.query.q ? String(req.query.q) : undefined,
    format: req.query.format ? String(req.query.format) : undefined,
    aspectRatio: req.query.aspectRatio ? String(req.query.aspectRatio) : undefined,
    folderId: req.query.folderId ? String(req.query.folderId) : undefined,
    tag: req.query.tag ? String(req.query.tag) : undefined,
    category: req.query.category ? String(req.query.category) : undefined,
    family: req.query.family ? String(req.query.family) : undefined,
    subfamily: req.query.subfamily ? String(req.query.subfamily) : undefined,
    color: req.query.color ? String(req.query.color) : undefined,
    language: req.query.language ? String(req.query.language) : undefined,
    status: (req.query.status ? String(req.query.status) : 'valid') as 'valid' | 'corrupted' | 'all',
    favorites: req.query.favorites === 'true' || req.query.favorites === '1',
    sort: req.query.sort ? String(req.query.sort) : undefined,
    groupBy: (req.query.groupBy ? String(req.query.groupBy) : 'none') as GroupByOption,
    page: req.query.page ? Number(req.query.page) : 1,
    limit: req.query.limit ? Number(req.query.limit) : 20,
    groupPreviewLimit: req.query.groupPreviewLimit ? Number(req.query.groupPreviewLimit) : 12,
  });

  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, no-cache');
  res.json({ ...result, catalogVersion });

  // Opportunistically warm uncached thumbnails for the current page in low-priority background pool
  const visibleIds =
    result.mode === 'grid'
      ? result.items.map((v) => v.id)
      : result.groups.flatMap((g) => g.videos.map((v) => v.id));
  const missingThumbIds = visibleIds.filter((id) => !isThumbnailCached(userId, id, 640));
  if (missingThumbIds.length > 0) {
    jobOrchestrator.enqueue({
      userId,
      type: 'thumb-warm',
      priority: 10,
      payload: { videoIds: missingThumbIds.slice(0, 24), width: 640 },
    });
  }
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
