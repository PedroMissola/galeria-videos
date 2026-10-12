import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { scanDriveFolderDelegated } from '../services/driveScanner.js';
import { logger } from '../logger.js';

const router = Router();
router.use(requireAuth);

// POST /api/scan — delegated drive scanning executed on backend
router.post('/', async (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const accessToken = req.accessToken || req.body?.accessToken;
  const rootFolderId = req.body?.rootFolderId;

  if (!accessToken) {
    return res.status(401).json({ error: 'Missing access token for Google Drive scan' });
  }

  if (!rootFolderId) {
    return res.status(400).json({ error: 'Missing rootFolderId parameter' });
  }

  try {
    const summary = await scanDriveFolderDelegated(sub, accessToken, rootFolderId);
    res.json(summary);
  } catch (err) {
    logger.error('Error during delegated drive scan', {
      sub,
      error: (err as Error).message,
    });
    res.status(500).json({
      error: 'Falha ao executar varredura da pasta no Google Drive',
      details: (err as Error).message,
    });
  }
});

export default router;
