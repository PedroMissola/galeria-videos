import { Router } from 'express';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { logger } from '../logger.js';
import { db } from '../db.js';

interface DownloadTokenInfo {
  fileId: string;
  sub: string;
  accessToken: string;
  expiresAt: number;
}

const downloadTokens = new Map<string, DownloadTokenInfo>();

// Clean expired tokens periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of downloadTokens.entries()) {
    if (value.expiresAt <= now) {
      downloadTokens.delete(key);
    }
  }
}, 60000).unref();

const router = Router();

// POST /api/download-token — generates a 5-minute signed token for secure downloading
router.post('/download-token', requireAuth, (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const accessToken = req.accessToken;
  const fileId = req.body?.fileId;

  if (!fileId || typeof fileId !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid fileId parameter' });
  }

  if (!accessToken) {
    return res.status(401).json({ error: 'Missing active Google access token' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = Date.now() + 5 * 60 * 1000; // 5 min

  downloadTokens.set(token, {
    fileId,
    sub,
    accessToken,
    expiresAt,
  });

  res.json({
    url: `/api/download/${fileId}?token=${token}`,
    expiresAt,
  });
});

// GET /api/download/:id?token=... — stream proxy with signed token
router.get('/download/:id', async (req, res) => {
  const fileId = req.params.id;
  const token = String(req.query.token || '');

  const entry = downloadTokens.get(token);
  if (!entry || entry.fileId !== fileId || entry.expiresAt <= Date.now()) {
    return res.status(401).json({ error: 'Invalid, missing or expired download token' });
  }

  try {
    // Optional: lookup video name in DB for Content-Disposition
    const videoRow = db
      .prepare('SELECT name, mime_type FROM videos WHERE id = ? LIMIT 1')
      .get(fileId) as { name?: string; mime_type?: string } | undefined;

    const driveUrl = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`;
    const driveRes = await fetch(driveUrl, {
      headers: {
        Authorization: `Bearer ${entry.accessToken}`,
        Accept: '*/*',
      },
    });

    if (!driveRes.ok) {
      logger.error('Google Drive download proxy stream failed', {
        status: driveRes.status,
        statusText: driveRes.statusText,
        fileId,
      });
      return res.status(driveRes.status).json({
        error: `Google Drive API error (${driveRes.status}): ${driveRes.statusText}`,
      });
    }

    const contentType = driveRes.headers.get('content-type') || videoRow?.mime_type || 'video/mp4';
    const contentLength = driveRes.headers.get('content-length');
    const fileName = videoRow?.name || `video-${fileId}.mp4`;
    const safeName = encodeURIComponent(fileName);

    res.setHeader('Content-Type', contentType);
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${fileName.replace(/"/g, '')}"; filename*=UTF-8''${safeName}`,
    );

    if (!driveRes.body) {
      return res.status(500).json({ error: 'Empty response body from Google Drive' });
    }

    // Pipe Web stream directly to Node HTTP response
    // @ts-expect-error - Readable.fromWeb supports web ReadableStream
    const nodeStream = Readable.fromWeb(driveRes.body);
    await pipeline(nodeStream, res);
  } catch (err) {
    logger.error('Error while streaming video download', {
      fileId,
      error: (err as Error).message,
    });
    if (!res.headersSent) {
      res.status(500).json({ error: 'Download stream interrupted' });
    }
  }
});

export default router;
