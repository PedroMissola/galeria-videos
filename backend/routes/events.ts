import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { getCatalogVersion } from '../database/db.js';
import { eventBus } from '../runtime/eventBus.js';

const router = Router();

// GET /api/events — authenticated SSE stream for real-time catalog & job notifications
router.get('/', ...authedMiddleware, (req: AuthedRequest, res) => {
  const userId = req.user!.id;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  eventBus.subscribeUser(userId, req, res);
  res.write(
    `event: connected\ndata: ${JSON.stringify({
      userId,
      catalogVersion: getCatalogVersion(userId),
    })}\n\n`,
  );
});

export default router;
