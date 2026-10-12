import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { scanDriveFolderDelegated } from '../services/driveScanner.js';
import { logger } from '../logger.js';

const router = Router();
router.use(requireAuth);

// POST /api/scan — delegated drive scanning executed on backend with 30-second timeout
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

  const timeoutMs = 30000; // 30s timeout limit
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const summary = await scanDriveFolderDelegated(sub, accessToken, rootFolderId, controller.signal);
    clearTimeout(timer);
    res.json(summary);
  } catch (err: any) {
    clearTimeout(timer);

    const isTimeout =
      controller.signal.aborted ||
      err?.name === 'AbortError' ||
      err?.message?.includes('aborted') ||
      err?.message?.includes('timeout') ||
      err?.message?.includes('AbortError');

    if (isTimeout) {
      logger.warn('Delegated drive scan timed out after 30s', { sub, rootFolderId });
      return res.status(408).json({
        error: 'Tempo limite esgotado (Timeout de 30s) na varredura do Google Drive',
        code: 'SCAN_TIMEOUT',
        details:
          'A pasta FUNDOS é extensa e a resposta do Google Drive excedeu o limite de 30 segundos. O sistema manterá os vídeos do cache local e tentará novamente.',
      });
    }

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
