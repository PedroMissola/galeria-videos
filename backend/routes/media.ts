import http from 'node:http';
import { Router, type Response } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { serveVideoThumbnail, streamVideoFromDrive } from '../services/mediaService.js';
import { db } from '../database/db.js';
import { mediaWorkerHost } from '../runtime/mediaWorkerHost.js';
import { resourceGuard } from '../runtime/resourceGuard.js';
import { logger } from '../utils/logger.js';

const router = Router();
router.use(...authedMiddleware);

interface VideoRow {
  id: string;
  name: string;
  mime_type?: string;
  size_bytes?: number;
}

/**
 * Encaminha o stream para o processo de mídia.
 * Retorna false quando o worker não está pronto, para a rota atender no próprio processo.
 */
function proxyToWorker(opts: {
  req: AuthedRequest;
  res: Response;
  ownerUserId: string;
  videoId: string;
  disposition: 'inline' | 'attachment';
  videoRow: VideoRow;
}): Promise<boolean> {
  const port = mediaWorkerHost.getPort();
  if (!port) return Promise.resolve(false);

  const { req, res, ownerUserId, videoId, disposition, videoRow } = opts;
  const headers: Record<string, string> = {
    'x-internal-secret': mediaWorkerHost.getSecret(),
    'x-owner-id': ownerUserId,
    'x-video-id': videoId,
    'x-video-name': encodeURIComponent(videoRow.name || `video-${videoId}.mp4`),
    'x-video-mime': videoRow.mime_type || 'video/mp4',
    'x-video-size': String(videoRow.size_bytes || 0),
  };
  if (req.headers.range) headers.range = String(req.headers.range);

  return new Promise<boolean>((resolve) => {
    let settled = false;

    const workerReq = http.request(
      {
        host: '127.0.0.1',
        port,
        path: disposition === 'attachment' ? '/download' : '/stream',
        method: 'GET',
        headers,
      },
      (workerRes) => {
        settled = true;
        res.status(workerRes.statusCode || 502);

        const passthrough = [
          'content-type',
          'content-length',
          'content-range',
          'accept-ranges',
          'cache-control',
          'content-disposition',
          'retry-after',
        ];
        for (const name of passthrough) {
          const value = workerRes.headers[name];
          if (value !== undefined) {
            res.setHeader(name, Array.isArray(value) ? value[0] : value);
          }
        }

        resourceGuard.beginStream();
        res.on('close', () => {
          resourceGuard.endStream();
          workerReq.destroy();
        });
        workerRes.on('error', () => res.destroy());
        workerRes.pipe(res);
        resolve(true);
      },
    );

    workerReq.on('error', (err) => {
      if (settled) return;
      settled = true;
      logger.warn('Media worker indisponível, usando stream local', { error: err.message });
      resolve(false);
    });

    workerReq.end();
  });
}

async function handleMedia(
  req: AuthedRequest,
  res: Response,
  disposition: 'inline' | 'attachment',
): Promise<void> {
  const ownerUserId = req.user!.id;
  const videoId = req.params.id;

  const videoRow = db
    .prepare('SELECT id, name, mime_type, size_bytes FROM videos WHERE user_id = ? AND id = ? LIMIT 1')
    .get(ownerUserId, videoId) as VideoRow | undefined;

  if (videoRow) {
    const proxied = await proxyToWorker({
      req,
      res,
      ownerUserId,
      videoId,
      disposition,
      videoRow,
    }).catch(() => false);
    if (proxied) return;
  }

  await streamVideoFromDrive({ req, res, ownerUserId, videoId, disposition });
}

// GET /api/media/:id/stream — HTML5 video streaming with HTTP Range (206 Partial Content)
router.get('/:id/stream', async (req: AuthedRequest, res) => {
  await handleMedia(req, res, 'inline');
});

// GET /api/media/:id/download — direct streaming download to browser
router.get('/:id/download', async (req: AuthedRequest, res) => {
  await handleMedia(req, res, 'attachment');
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
