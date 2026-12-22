import crypto from 'node:crypto';
import { Router } from 'express';
import { DriveAuthError, getValidDriveAccessToken } from '../services/driveAuth.js';
import { mediaWorkerHost } from '../runtime/mediaWorkerHost.js';
import { resourceGuard } from '../runtime/resourceGuard.js';

const router = Router();

// Só o processo de mídia (mesma máquina) conhece o segredo gerado no boot
router.use((req, res, next) => {
  const secret = mediaWorkerHost.getSecret();
  const provided = String(req.headers['x-internal-secret'] || '');
  if (!secret || provided.length !== secret.length) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  if (!crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(secret))) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  next();
});

router.post('/media-token', async (req, res) => {
  const userId = String(req.body?.userId || '');
  const forceRefresh = Boolean(req.body?.forceRefresh);
  if (!userId) {
    res.status(400).json({ error: 'missing userId' });
    return;
  }
  try {
    const token = await getValidDriveAccessToken(userId, forceRefresh);
    res.json({ token });
  } catch (err) {
    if (err instanceof DriveAuthError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'token_error' });
  }
});

router.post('/drive-backoff', (req, res) => {
  const delayMs = Number(req.body?.delayMs || 0);
  if (Number.isFinite(delayMs) && delayMs > 0) {
    resourceGuard.reportDriveBackoff(delayMs);
  }
  res.json({ ok: true });
});

export default router;
