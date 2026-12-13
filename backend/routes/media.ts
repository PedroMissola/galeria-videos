import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { serveVideoThumbnail, streamVideoFromDrive } from '../services/mediaService.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/media/:id/stream — HTML5 video streaming with HTTP Range (206 Partial Content)
router.get('/:id/stream', async (req: AuthedRequest, res) => {
  await streamVideoFromDrive({
    req,
    res,
    ownerUserId: req.user!.id,
    videoId: req.params.id,
    disposition: 'inline',
  });
});

// GET /api/media/:id/download — direct streaming download to browser
router.get('/:id/download', async (req: AuthedRequest, res) => {
  await streamVideoFromDrive({
    req,
    res,
    ownerUserId: req.user!.id,
    videoId: req.params.id,
    disposition: 'attachment',
  });
});

// GET /api/media/:id/thumbnail?w=640 — cached thumbnail proxy
router.get('/:id/thumbnail', async (req: AuthedRequest, res) => {
  const rawW = Number(req.query.w || 640);
  const width = Number.isFinite(rawW) && rawW > 0 ? rawW : 640;

  await serveVideoThumbnail({
    req,
    res,
    ownerUserId: req.user!.id,
    videoId: req.params.id,
    width,
  });
});

export default router;
