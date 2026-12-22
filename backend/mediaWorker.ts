import express from 'express';
import http from 'node:http';
import { logger } from './utils/logger.js';
import { DriveAuthError, setDriveTokenProvider } from './services/driveAuth.js';
import {
  MAX_CONCURRENT_MEDIA_STREAMS,
  STREAM_BUFFER_BYTES,
  STREAM_PREBUFFER_BYTES,
  streamVideoFromDrive,
} from './services/mediaService.js';
import { getMediaCacheStats } from './services/mediaPrefixCache.js';
import { getFaststartStats } from './services/mediaFaststart.js';
import { resourceGuard } from './runtime/resourceGuard.js';
import { streamMetrics } from './runtime/streamMetrics.js';

const SECRET = process.env.MEDIA_WORKER_SECRET || '';
const MAIN_PORT = Number(process.env.MAIN_PORT || 80);

function callMain(path: string, body: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port: MAIN_PORT,
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          'x-internal-secret': SECRET,
        },
        timeout: 15_000,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data || '{}'));
          } catch {
            reject(new Error('invalid_json'));
          }
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(payload);
  });
}

// O worker não fala com o Google: pede o token ao processo principal (single-flight lá)
setDriveTokenProvider(async (userId, forceRefresh) => {
  const data = await callMain('/internal/media-token', { userId, forceRefresh });
  if (!data?.token) {
    throw new DriveAuthError(data?.error || 'Token do Google Drive indisponível.');
  }
  return String(data.token);
});

// Repassa o backoff do Drive para o processo principal, que decide sobre os jobs de fundo
resourceGuard.onDriveBackoff((delayMs) => {
  callMain('/internal/drive-backoff', { delayMs }).catch(() => {});
});

const app = express();

app.use((req, res, next) => {
  const provided = String(req.headers['x-internal-secret'] || '');
  if (!SECRET || provided !== SECRET) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  next();
});

function makeHandler(disposition: 'inline' | 'attachment') {
  return async (req: express.Request, res: express.Response) => {
    const ownerUserId = String(req.headers['x-owner-id'] || '');
    const videoId = String(req.headers['x-video-id'] || '');
    if (!ownerUserId || !videoId) {
      res.status(400).json({ error: 'missing ids' });
      return;
    }

    let name = `video-${videoId}.mp4`;
    try {
      const rawName = req.headers['x-video-name'];
      if (typeof rawName === 'string' && rawName) name = decodeURIComponent(rawName);
    } catch {
      // mantém o nome padrão
    }

    await streamVideoFromDrive({
      req: { headers: { range: req.headers.range } } as any,
      res,
      ownerUserId,
      videoId,
      disposition,
      videoRow: {
        id: videoId,
        name,
        mime_type: String(req.headers['x-video-mime'] || 'video/mp4'),
        size_bytes: Number(req.headers['x-video-size'] || 0) || 0,
      },
    });
  };
}

app.get('/stream', makeHandler('inline'));
app.get('/download', makeHandler('attachment'));

app.get('/stats', async (_req, res) => {
  res.json({
    streams: {
      ...streamMetrics.getSnapshot(),
      limits: {
        maxConcurrent: MAX_CONCURRENT_MEDIA_STREAMS,
        driveBackoffRemainingMs: resourceGuard.getDriveBackoffRemainingMs(),
        bufferBytes: STREAM_BUFFER_BYTES,
        prebufferBytes: STREAM_PREBUFFER_BYTES,
      },
    },
    mediaCache: await getMediaCacheStats().catch(() => null),
    faststart: await getFaststartStats().catch(() => null),
  });
});

const server = app.listen(0, '127.0.0.1', () => {
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  logger.info('Media worker escutando em 127.0.0.1', { port });
  process.send?.({ type: 'ready', port });
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
