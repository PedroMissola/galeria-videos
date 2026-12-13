import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { DriveAuthError, getValidDriveAccessToken } from '../services/driveAuth.js';
import { cancelScanJob, getScanStatus, startScanJob } from '../services/driveIndexer.js';

const router = Router();
router.use(...authedMiddleware);

// POST /api/scan — starts asynchronous background scan (returns 202 Accepted)
router.post('/', async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const rootFolderId = String(req.body?.rootFolderId || '').trim();
  const rootFolderName = String(req.body?.rootFolderName || 'FUNDOS').trim();
  const forceFull = Boolean(req.body?.forceFull);

  if (!rootFolderId) {
    return res.status(400).json({ error: 'Parâmetro rootFolderId obrigatório' });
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
    return res.status(500).json({
      error: 'Falha ao iniciar varredura do Google Drive',
      details: (err as Error).message,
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
