import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, migrate } from './db.js';
import { logger } from './logger.js';
import { userRateLimit } from './middleware/rateLimit.js';

import healthRouter from './routes/health.js';
import cacheRouter from './routes/cache.js';
import favoritesRouter from './routes/favorites.js';
import preferencesRouter from './routes/preferences.js';
import playlistRouter from './routes/playlist.js';
import scanRouter from './routes/scan.js';
import statsRouter from './routes/stats.js';
import searchRouter from './routes/search.js';
import downloadRouter from './routes/download.js';
import duplicatesRouter from './routes/duplicates.js';
import timelineRouter from './routes/timeline.js';
import similarRouter from './routes/similar.js';
import liveRouter from './routes/live.js';
import pipelineRouter from './routes/pipeline.js';
import { startPipelineScheduler, stopPipelineScheduler } from './services/pipelineScheduler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Apply SQLite schema migrations
migrate();

const app = express();
app.use(express.json({ limit: '25mb' }));

// CORS configuration
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const isProd = process.env.NODE_ENV === 'production';
  const appUrl = process.env.APP_URL;

  let allowOrigin = '';
  if (!isProd) {
    allowOrigin = origin || '*';
  } else if (appUrl && origin === appUrl) {
    allowOrigin = appUrl;
  } else if (!appUrl) {
    allowOrigin = origin || '*';
  }

  if (allowOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Timeout middleware: add timeout headers and connection limit to avoid hanging requests
app.use((req, res, next) => {
  res.setHeader('Keep-Alive', 'timeout=35, max=1000');

  // Skip long-running video streaming and download proxy endpoints
  if (req.path.includes('/media') || req.path.includes('/download')) {
    return next();
  }

  // Abort hanging API requests after 35 seconds
  req.setTimeout(35000, () => {
    if (!res.headersSent) {
      res.status(408).json({
        error: 'Request Timeout',
        message: 'A requisição excedeu o tempo limite do servidor (35s).',
      });
    }
  });

  next();
});

// Health check routes (unauthenticated)
app.use('/api/health', healthRouter);

// Apply in-memory user rate limiting on API endpoints
app.use('/api', userRateLimit);

// Mount API feature routes
app.use('/api/cache', cacheRouter);
app.use('/api/favorites', favoritesRouter);
app.use('/api/preferences', preferencesRouter);
app.use('/api/playlist', playlistRouter);
app.use('/api/scan', scanRouter);
app.use('/api/stats', statsRouter);
app.use('/api/search', searchRouter);
app.use('/api', downloadRouter); // /api/download-token and /api/download/:id
app.use('/api/duplicates', duplicatesRouter);
app.use('/api/timeline', timelineRouter);
app.use('/api/videos', similarRouter);
app.use('/api/live', liveRouter);
app.use('/api/pipeline', pipelineRouter);

// Serve built Vite frontend in production
const distDir = path.join(__dirname, '..', 'dist');
app.use(express.static(distDir));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint não encontrado' });
  }
  res.sendFile(path.join(distDir, 'index.html'), (err) => {
    if (err) {
      next();
    }
  });
});

const port = Number(process.env.PORT || (process.env.NODE_ENV === 'production' ? 80 : 8080));
const host = '0.0.0.0';

const server = app.listen(port, host, () => {
  logger.info(`Server escutando em ${host}:${port}`, {
    port,
    host,
    nodeEnv: process.env.NODE_ENV || 'development',
  });

  // Iniciar o agendador automático noturno do pipeline (00:00)
  startPipelineScheduler();
});

// Configure server connection timeouts to avoid hanging requests
server.timeout = 60000;
server.keepAliveTimeout = 35000;
server.headersTimeout = 40000;

// Graceful shutdown
let isShuttingDown = false;
function shutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`Sinal ${signal} recebido, iniciando encerramento gracioso...`, { signal });

  // Pausar o scheduler
  stopPipelineScheduler();

  const forceTimeout = setTimeout(() => {
    logger.error('Encerramento gracioso excedeu tempo limite de 10s, forçando saída');
    process.exit(1);
  }, 10000);
  forceTimeout.unref();

  server.close(() => {
    logger.info('Servidor HTTP encerrado, fechando banco SQLite...');
    try {
      db.close();
      logger.info('Banco SQLite fechado com sucesso');
    } catch (err) {
      logger.error('Erro ao fechar banco SQLite', { error: (err as Error).message });
    }
    clearTimeout(forceTimeout);
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export default app;