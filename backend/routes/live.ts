import { Router } from 'express';
import crypto from 'node:crypto';
import { db } from '../database/db.js';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { ipPublicRateLimit } from '../middlewares/rateLimit.js';
import { streamVideoFromDrive } from '../services/mediaService.js';
import { eventBus } from '../runtime/eventBus.js';
import { logger } from '../utils/logger.js';

const router = Router();

let ephemeralDevChannelSecret: string | null = null;

function resolveConfiguredChannelSecret(): string {
  return (
    process.env.LIVE_CHANNEL_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    ''
  );
}

if (process.env.NODE_ENV === 'production' && !resolveConfiguredChannelSecret()) {
  throw new Error(
    'FATAL: LIVE_CHANNEL_SECRET (ou BETTER_AUTH_SECRET) é obrigatório em NODE_ENV=production.',
  );
}

function getChannelSecret(): string {
  const configured = resolveConfiguredChannelSecret();
  if (configured) return configured;

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'FATAL: LIVE_CHANNEL_SECRET (ou BETTER_AUTH_SECRET) é obrigatório em NODE_ENV=production.',
    );
  }

  if (!ephemeralDevChannelSecret) {
    ephemeralDevChannelSecret = crypto.randomBytes(32).toString('hex');
    logger.warn(
      'LIVE_CHANNEL_SECRET e BETTER_AUTH_SECRET ausentes; usando segredo efêmero em memória apenas para desenvolvimento.',
    );
  }
  return ephemeralDevChannelSecret;
}

export function deriveChannelKey(channel: string, keyVersion: number): string {
  return crypto
    .createHmac('sha256', getChannelSecret())
    .update(`${channel}:${keyVersion}`)
    .digest('base64url')
    .slice(0, 24);
}

function verifyChannelKey(channel: string, keyVersion: number, providedKey: string): boolean {
  if (!Number.isInteger(keyVersion) || keyVersion <= 0) {
    return false;
  }
  if (!providedKey) return false;
  const expected = deriveChannelKey(channel, keyVersion);
  const a = Buffer.from(providedKey);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/* ----------------- ROTAS AUTENTICADAS (Estúdio / Usuário) ----------------- */

// GET /api/live/channel — returns current active non-revoked, non-expired channel or creates one
router.get('/channel', ...authedMiddleware, (req: AuthedRequest, res) => {
  const userId = req.user!.id;

  let row = db
    .prepare(
      `SELECT channel, key_version, expires_at
       FROM live_channels
       WHERE user_id = ?
         AND COALESCE(is_revoked, 0) = 0
         AND COALESCE(key_version, 0) > 0
         AND (expires_at IS NULL OR expires_at > unixepoch())
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(userId) as { channel: string; key_version?: number; expires_at?: number | null } | undefined;

  if (!row) {
    const channel = crypto.randomBytes(8).toString('hex');
    ioCoordinator.writeImmediateSync('live:getOrCreateChannel', (_writer, stmt) => {
      stmt(
        `INSERT INTO live_channels (channel, user_id, key_version, is_revoked)
         VALUES (?, ?, 1, 0)`,
      ).run(channel, userId);
    });
    row = { channel, key_version: 1, expires_at: null };
  }

  const keyVersion = row.key_version ?? 1;
  const key = deriveChannelKey(row.channel, keyVersion);

  res.json({
    channel: row.channel,
    key,
    keyVersion,
    expiresAt: row.expires_at ?? null,
  });
});

// POST /api/live/channel — revokes previous channels, closes their SSE streams, and generates a fresh channel + key
router.post('/channel', ...authedMiddleware, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const channel = crypto.randomBytes(8).toString('hex');

  const previousChannels = db
    .prepare(
      `SELECT channel FROM live_channels
       WHERE user_id = ? AND COALESCE(is_revoked, 0) = 0`,
    )
    .all(userId) as Array<{ channel: string }>;

  ioCoordinator.writeImmediateSync('live:createChannel', (_writer, stmt) => {
    stmt('UPDATE live_channels SET is_revoked = 1, updated_at = unixepoch() WHERE user_id = ?').run(userId);
    stmt(
      `INSERT INTO live_channels (channel, user_id, key_version, is_revoked)
       VALUES (?, ?, 1, 0)`,
    ).run(channel, userId);
  });

  for (const prev of previousChannels) {
    eventBus.closeLiveChannel(prev.channel);
  }

  const key = deriveChannelKey(channel, 1);
  logger.info('Novo canal OBS Live criado com chave revogável', { userId, channel });

  res.json({ channel, key, keyVersion: 1 });
});

// POST /api/live/:channel/revoke — revokes OBS channel access and closes active SSE connections immediately
router.post('/:channel/revoke', ...authedMiddleware, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { channel } = req.params;

  const info = ioCoordinator.writeImmediateSync('live:revokeChannel', (_writer, stmt) =>
    stmt(
      'UPDATE live_channels SET is_revoked = 1, updated_at = unixepoch() WHERE channel = ? AND user_id = ?',
    ).run(channel, userId),
  );

  if (info.changes === 0) {
    return res.status(404).json({ error: 'Canal não encontrado' });
  }

  const closedStreams = eventBus.closeLiveChannel(channel);
  res.json({ ok: true, revoked: true, closedStreams });
});

// POST /api/live/:channel/state — studio pushes playback state to an existing channel owned by user
router.post('/:channel/state', ...authedMiddleware, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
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

  const existing = db
    .prepare('SELECT user_id, is_revoked, expires_at, key_version FROM live_channels WHERE channel = ? LIMIT 1')
    .get(channel) as
    | { user_id: string; is_revoked: number; expires_at?: number | null; key_version?: number }
    | undefined;

  if (!existing) {
    return res.status(404).json({
      error: 'Canal de transmissão não encontrado. Crie um canal antes de atualizar o estado.',
    });
  }
  if (existing.user_id !== userId) {
    return res.status(403).json({ error: 'Sem permissão para controlar este canal' });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (existing.is_revoked || (existing.expires_at && existing.expires_at <= nowSec)) {
    return res.status(410).json({ error: 'Canal revogado ou expirado. Gere um novo link no estúdio.' });
  }

  let normalizedVideoId: string | null = null;
  let videoMeta: { name?: string; mime_type?: string } | undefined;
  if (videoId !== undefined && videoId !== null) {
    if (typeof videoId !== 'string' || !videoId.trim()) {
      return res.status(400).json({ error: 'videoId inválido' });
    }
    normalizedVideoId = videoId.trim();
    videoMeta = db
      .prepare('SELECT name, mime_type FROM videos WHERE user_id = ? AND id = ? LIMIT 1')
      .get(userId, normalizedVideoId) as { name?: string; mime_type?: string } | undefined;

    if (!videoMeta) {
      return res.status(404).json({ error: 'Vídeo não encontrado no catálogo do usuário' });
    }
  }

  const configJson = videoConfig ? JSON.stringify(videoConfig) : null;

  ioCoordinator.writeImmediateSync('live:pushState', (_writer, stmt) => {
    stmt(
      `UPDATE live_channels SET
         video_id     = ?,
         current_time = ?,
         is_playing   = ?,
         is_muted     = ?,
         volume       = ?,
         is_looping   = ?,
         video_config = COALESCE(?, video_config),
         updated_at   = unixepoch()
       WHERE channel = ? AND user_id = ?`,
    ).run(
      normalizedVideoId,
      currentTime,
      isPlaying ? 1 : 0,
      isMuted ? 1 : 0,
      volume,
      isLooping ? 1 : 0,
      configJson,
      channel,
      userId,
    );
  });

  res.json({ ok: true });

  // Push instant update to connected OBS Browser Source SSE clients
  const kv = Number(existing.key_version ?? 1);
  const keyQuery = `?k=${encodeURIComponent(deriveChannelKey(channel, kv))}`;

  eventBus.emitToLiveChannel(channel, 'live:state', {
    channel,
    videoId: normalizedVideoId,
    name: videoMeta?.name ?? null,
    mimeType: videoMeta?.mime_type ?? null,
    currentTime,
    isPlaying: Boolean(isPlaying),
    isMuted: Boolean(isMuted),
    volume,
    isLooping: Boolean(isLooping),
    videoConfig: videoConfig ?? null,
    tokenValid: true,
    mediaUrl: normalizedVideoId ? `/api/live/${encodeURIComponent(channel)}/media${keyQuery}` : null,
  });
});

/* ----------------- ROTAS PÚBLICAS (OBS Browser Source) ----------------- */

// GET /api/live/:channel/events — SSE stream for instant OBS state updates
router.get('/:channel/events', ipPublicRateLimit, (req, res) => {
  const { channel } = req.params;
  const providedKey = String(req.query.k || '');

  const row = db
    .prepare('SELECT key_version, is_revoked, expires_at FROM live_channels WHERE channel = ?')
    .get(channel) as { key_version?: number; is_revoked?: number; expires_at?: number | null } | undefined;

  if (!row) {
    return res.status(404).json({ error: 'Canal de transmissão não encontrado' });
  }
  if (row.is_revoked || (row.expires_at && row.expires_at <= Math.floor(Date.now() / 1000))) {
    return res.status(403).json({ error: 'Canal revogado ou expirado' });
  }
  if (!verifyChannelKey(channel, Number(row.key_version ?? 0), providedKey)) {
    return res.status(403).json({ error: 'Chave de acesso do canal inválida' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  eventBus.subscribeLiveChannel(channel, req, res);
  res.write(`event: connected\ndata: ${JSON.stringify({ channel })}\n\n`);
});

// GET /api/live/:channel — returns current playback state for authorized OBS channel
router.get('/:channel', ipPublicRateLimit, (req, res) => {
  const { channel } = req.params;
  const providedKey = String(req.query.k || '');

  const row = db
    .prepare(
      `SELECT lc.user_id, lc.video_id, lc.current_time, lc.is_playing, lc.is_muted,
              lc.volume, lc.is_looping, lc.video_config, lc.key_version, lc.is_revoked, lc.expires_at,
              v.name, v.mime_type, v.width, v.height
       FROM live_channels lc
       LEFT JOIN videos v ON v.user_id = lc.user_id AND v.id = lc.video_id
       WHERE lc.channel = ?`,
    )
    .get(channel) as any;

  if (!row) {
    return res.status(404).json({ error: 'Canal de transmissão não encontrado' });
  }

  if (row.is_revoked) {
    return res.status(403).json({ error: 'Acesso deste canal foi revogado' });
  }

  if (row.expires_at && row.expires_at <= Math.floor(Date.now() / 1000)) {
    return res.status(403).json({ error: 'Link do canal expirado' });
  }

  const keyVersion = Number(row.key_version ?? 0);
  if (!verifyChannelKey(channel, keyVersion, providedKey)) {
    return res.status(403).json({ error: 'Chave de acesso do canal inválida' });
  }

  let videoConfig = null;
  if (row.video_config) {
    try {
      videoConfig = JSON.parse(row.video_config);
    } catch {
      // ignore invalid JSON
    }
  }

  const keyQuery = providedKey ? `?k=${encodeURIComponent(providedKey)}` : '';

  res.json({
    channel,
    videoId: row.video_id,
    name: row.name,
    mimeType: row.mime_type,
    currentTime: row.current_time,
    isPlaying: Boolean(row.is_playing),
    isMuted: Boolean(row.is_muted),
    volume: row.volume,
    isLooping: Boolean(row.is_looping),
    videoConfig,
    tokenValid: true,
    mediaUrl: row.video_id ? `/api/live/${encodeURIComponent(channel)}/media${keyQuery}` : null,
  });
});

// GET /api/live/:channel/media — streams ONLY the active video of the authorized channel via centralized mediaService
router.get('/:channel/media', ipPublicRateLimit, async (req, res) => {
  const { channel } = req.params;
  const providedKey = String(req.query.k || '');

  const row = db
    .prepare(
      `SELECT user_id, video_id, key_version, is_revoked, expires_at
       FROM live_channels WHERE channel = ?`,
    )
    .get(channel) as
    | {
        user_id: string;
        video_id: string | null;
        key_version?: number;
        is_revoked?: number;
        expires_at?: number | null;
      }
    | undefined;

  if (!row || !row.video_id) {
    return res.status(404).end();
  }

  if (row.is_revoked || (row.expires_at && row.expires_at <= Math.floor(Date.now() / 1000))) {
    return res.status(403).json({ error: 'Canal revogado ou expirado' });
  }

  const keyVersion = Number(row.key_version ?? 0);
  if (!verifyChannelKey(channel, keyVersion, providedKey)) {
    return res.status(403).json({ error: 'Chave de acesso do canal inválida' });
  }

  await streamVideoFromDrive({
    req,
    res,
    ownerUserId: row.user_id,
    videoId: row.video_id,
    disposition: 'inline',
  });
});

export default router;
