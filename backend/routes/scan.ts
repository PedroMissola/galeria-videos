import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { DriveAuthError, getValidDriveAccessToken } from '../services/driveAuth.js';
import { cancelScanJob, getScanStatus, startScanJob } from '../services/driveIndexer.js';
import { logger } from '../utils/logger.js';

const router = Router();
router.use(...authedMiddleware);

const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

// POST /api/scan — starts asynchronous background scan (returns 202 Accepted)
router.post('/', async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const rootFolderId = String(req.body?.rootFolderId || '').trim();
  const rootFolderName = String(req.body?.rootFolderName || 'FUNDOS').trim();
  const forceFull = Boolean(req.body?.forceFull);

  if (!rootFolderId) {
    return res.status(400).json({ error: 'Parâmetro rootFolderId obrigatório' });
  }
  if (!DRIVE_ID_RE.test(rootFolderId)) {
    return res.status(400).json({ error: 'Parâmetro rootFolderId inválido' });
  }

  try {
    // Validate Drive authorization upfront before queuing background job
    await getValidDriveAccessToken(userId);
    const job = startScanJob(userId, rootFolderId, rootFolderName, forceFull);
    return res.status(202).json({ ok: true, job });
  } catch (err) {
    if (err instanceof DriveAuthError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    logger.error('Failed to start Drive scan', {
      userId,
      rootFolderId,
      err: (err as Error)?.message || String(err),
    });
    return res.status(500).json({
      error: 'Falha ao iniciar varredura do Google Drive',
    });
  }
});

// GET /api/scan/status — returns current/latest scan job and sync state
router.get('/status', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  res.json(getScanStatus(userId));
});

// POST /api/scan/cancel — cancels active scan job for the user
router.post('/cancel', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const cancelled = cancelScanJob(userId);
  res.json({ ok: true, cancelled });
});

export default router;
