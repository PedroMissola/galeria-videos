import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import {
  DriveAuthError,
  disconnectDrive,
  getDriveAuthStatus,
  getValidDriveAccessToken,
} from '../services/driveAuth.js';
import { logger } from '../utils/logger.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/drive/status — returns Google Drive OAuth authorization state separately from gallery session
router.get('/status', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  res.json(getDriveAuthStatus(userId));
});

// POST /api/drive/disconnect — disconnects Drive OAuth tokens without logging out or deleting catalog
router.post('/disconnect', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  disconnectDrive(userId);
  res.json({ ok: true, status: getDriveAuthStatus(userId) });
});

// GET /api/drive/folders?q=... — searches folders on Google Drive via backend
router.get('/folders', async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const queryName = String(req.query.q || 'FUNDOS').trim();

  try {
    const accessToken = await getValidDriveAccessToken(userId);
    const escaped = queryName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const driveQuery =
      queryName.toUpperCase() === 'FUNDOS'
        ? `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains 'FUNDOS'`
        : `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains '${escaped}'`;

    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      driveQuery,
    )}&fields=files(id,name,parents)&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`;

    const driveRes = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });

    if (driveRes.status === 401) {
      const refreshed = await getValidDriveAccessToken(userId, true);
      const retryRes = await fetch(url, {
        headers: { Authorization: `Bearer ${refreshed}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!retryRes.ok) {
        return res.status(retryRes.status).json({ error: 'Falha ao consultar pastas no Google Drive' });
      }
      const data = (await retryRes.json()) as { files?: Array<{ id: string; name: string; parents?: string[] }> };
      return res.json({
        folders: (data.files || []).map((f) => ({
          id: f.id,
          name: f.name,
          parentId: f.parents?.[0],
          path: f.name,
        })),
      });
    }

    if (!driveRes.ok) {
      return res.status(driveRes.status).json({ error: 'Falha ao consultar pastas no Google Drive' });
    }

    const data = (await driveRes.json()) as { files?: Array<{ id: string; name: string; parents?: string[] }> };
    return res.json({
      folders: (data.files || []).map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parents?.[0],
        path: f.name,
      })),
    });
  } catch (err) {
    if (err instanceof DriveAuthError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    logger.error('Failed to search Google Drive folders', {
      userId,
      error: (err as Error).message,
    });
    return res.status(500).json({ error: 'Erro ao buscar pastas no Google Drive' });
  }
});

export default router;
