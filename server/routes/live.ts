import { Router } from 'express';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { db } from '../db.js';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { logger } from '../logger.js';

const router = Router();

/* ----------------- ROTAS AUTENTICADAS (Estúdio / Usuário) ----------------- */

// GET /api/live/channel — busca o canal atual do usuário ou cria um novo
router.get('/channel', requireAuth, (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  let row = db
    .prepare('SELECT channel FROM live_channels WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1')
    .get(sub) as { channel: string } | undefined;

  if (!row) {
    const channel = crypto.randomBytes(8).toString('hex');
    db.prepare('INSERT INTO live_channels (channel, user_id) VALUES (?, ?)').run(channel, sub);
    row = { channel };
  }

  res.json({ channel: row.channel });
});

// POST /api/live/channel — gera um novo canal (rotaciona o link do OBS)
router.post('/channel', requireAuth, (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const channel = crypto.randomBytes(8).toString('hex'); // 16 caracteres únicos

  db.prepare('INSERT INTO live_channels (channel, user_id) VALUES (?, ?)').run(channel, sub);
  logger.info('Novo canal OBS Live criado', { sub, channel });

  res.json({ channel });
});

// POST /api/live/:channel/state — o estúdio empurra o estado de reprodução
router.post('/:channel/state', requireAuth, (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const { channel } = req.params;
  const {
    videoId,
    currentTime = 0,
    isPlaying = false,
    isMuted = true,
    volume = 1,
    isLooping = true,
    videoConfig,
  } = req.body ?? {};

  const configJson = videoConfig ? JSON.stringify(videoConfig) : null;
  const accessToken = req.accessToken;
  const expiresAt = Math.floor(Date.now() / 1000) + 55 * 60; // 55 minutos de margem

  db.prepare(
    `INSERT INTO live_channels (
       channel, user_id, video_id, current_time, is_playing, is_muted, volume, is_looping,
       access_token, access_token_expires_at, video_config, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
     ON CONFLICT(channel) DO UPDATE SET
       video_id = excluded.video_id,
       current_time = excluded.current_time,
       is_playing = excluded.is_playing,
       is_muted = excluded.is_muted,
       volume = excluded.volume,
       is_looping = excluded.is_looping,
       access_token = COALESCE(excluded.access_token, live_channels.access_token),
       access_token_expires_at = COALESCE(excluded.access_token_expires_at, live_channels.access_token_expires_at),
       video_config = COALESCE(excluded.video_config, live_channels.video_config),
       updated_at = unixepoch()`,
  ).run(
    channel,
    sub,
    videoId ?? null,
    currentTime,
    isPlaying ? 1 : 0,
    isMuted ? 1 : 0,
    volume,
    isLooping ? 1 : 0,
    accessToken ?? null,
    expiresAt,
    configJson,
  );

  res.json({ ok: true });
});

/* ----------------- ROTAS PÚBLICAS (OBS Browser Source) ----------------- */

// GET /api/live/:channel — retorna estado atual do canal
router.get('/:channel', (req, res) => {
  const { channel } = req.params;

  const row = db
    .prepare(
      `SELECT lc.video_id, lc.current_time, lc.is_playing, lc.is_muted, lc.volume, lc.is_looping,
              lc.access_token, lc.access_token_expires_at, lc.video_config,
              v.name, v.mime_type, v.thumbnail_link, v.width, v.height
       FROM live_channels lc
       LEFT JOIN videos v ON v.id = lc.video_id
       WHERE lc.channel = ?`,
    )
    .get(channel) as any;

  if (!row) {
    return res.status(404).json({ error: 'Canal de transmissão não encontrado' });
  }

  const tokenValid =
    row.access_token &&
    row.access_token_expires_at > Math.floor(Date.now() / 1000);

  let videoConfig = null;
  if (row.video_config) {
    try {
      videoConfig = JSON.parse(row.video_config);
    } catch {}
  }

  res.json({
    channel,
    videoId: row.video_id,
    name: row.name,
    mimeType: row.mime_type,
    currentTime: row.current_time,
    isPlaying: !!row.is_playing,
    isMuted: !!row.is_muted,
    volume: row.volume,
    isLooping: !!row.is_looping,
    videoConfig,
    tokenValid: !!tokenValid,
    mediaUrl: row.video_id && tokenValid ? `/api/live/${channel}/media` : null,
  });
});

// GET /api/live/:channel/media — proxy streaming direto do Google Drive com suporte a Range requests
router.get('/:channel/media', async (req, res) => {
  const { channel } = req.params;

  const row = db
    .prepare(
      `SELECT video_id, access_token, access_token_expires_at
       FROM live_channels WHERE channel = ?`,
    )
    .get(channel) as any;

  if (!row || !row.video_id) {
    return res.status(404).end();
  }

  if (!row.access_token || row.access_token_expires_at <= Math.floor(Date.now() / 1000)) {
    return res.status(401).json({ error: 'Token do Google Drive expirado. Abra o estúdio para renovar.' });
  }

  try {
    const driveUrl = `https://www.googleapis.com/drive/v3/files/${row.video_id}?alt=media&supportsAllDrives=true`;

    const requestHeaders: Record<string, string> = {
      Authorization: `Bearer ${row.access_token}`,
      Accept: '*/*',
    };

    // Forward Range header from OBS player (crucial for streaming & seeking)
    if (req.headers.range) {
      requestHeaders.Range = req.headers.range as string;
    }

    const driveRes = await fetch(driveUrl, { headers: requestHeaders });

    if (!driveRes.ok && driveRes.status !== 206) {
      logger.error('Google Drive live media proxy failed', {
        status: driveRes.status,
        statusText: driveRes.statusText,
        channel,
        videoId: row.video_id,
      });

      // If Google Drive rejects the token with 401 Unauthorized, invalidate the stored token immediately
      if (driveRes.status === 401) {
        try {
          db.prepare('UPDATE live_channels SET access_token_expires_at = 0 WHERE channel = ?').run(channel);
        } catch {}
      }

      return res.status(driveRes.status).end();
    }

    // Set response headers
    res.status(driveRes.status);
    res.setHeader('Content-Type', driveRes.headers.get('content-type') || 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');

    const contentLength = driveRes.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);

    const contentRange = driveRes.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (!driveRes.body) {
      return res.status(500).end();
    }

    // @ts-expect-error - Readable.fromWeb supports web ReadableStream
    const nodeStream = Readable.fromWeb(driveRes.body);
    nodeStream.pipe(res);
  } catch (err) {
    logger.error('Error streaming live media to OBS', {
      channel,
      error: (err as Error).message,
    });
    if (!res.headersSent) {
      res.status(500).end();
    }
  }
});

export default router;
