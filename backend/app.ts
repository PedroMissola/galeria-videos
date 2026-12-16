import express from 'express';
import path from 'node:path';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './auth/auth.js';
import { FRONTEND_DIST_DIR } from './config/paths.js';
import { ipAuthRateLimit } from './middlewares/rateLimit.js';
import { corsMiddleware, csrfOriginCheck, securityHeaders } from './middlewares/security.js';

import healthRouter from './routes/health.js';
import driveRouter from './routes/drive.js';
import favoritesRouter from './routes/favorites.js';
import preferencesRouter from './routes/preferences.js';
import playlistRouter from './routes/playlist.js';
import scanRouter from './routes/scan.js';
import statsRouter from './routes/stats.js';
import searchRouter from './routes/search.js';
import mediaRouter from './routes/media.js';
import duplicatesRouter from './routes/duplicates.js';
import timelineRouter from './routes/timeline.js';
import videosRouter from './routes/videos.js';
import liveRouter from './routes/live.js';
import pipelineRouter from './routes/pipeline.js';
import eventsRouter from './routes/events.js';
import jobsRouter from './routes/jobs.js';
import mlCatalogRouter from './routes/mlCatalog.js';
import { resourceGuard } from './runtime/resourceGuard.js';

const app = express();
app.set('trust proxy', 1);

// Security headers & strict CORS (supports credentials for HttpOnly session cookies)
app.use(securityHeaders);
app.use(corsMiddleware);

// Mount Better Auth handler BEFORE express.json() so it can read raw request streams
app.all('/api/auth/*', ipAuthRateLimit, toNodeHandler(auth));

// Parse JSON bodies after Better Auth
app.use(express.json({ limit: '2mb' }));

// CSRF Origin/Referer protection on mutating /api requests
app.use('/api', csrfOriginCheck);

// Track user/API activity for ResourceGuard idle detection & exempt long-lived SSE/streaming endpoints from 35s timeout
app.use((req, res, next) => {
  if (!req.path.includes('/events')) {
    resourceGuard.markActivity();
  }
  res.setHeader('Keep-Alive', 'timeout=35, max=1000');

  if (
    req.path.includes('/media') ||
    req.path.includes('/download') ||
    req.path.includes('/stream') ||
    req.path.includes('/events')
  ) {
    return next();
  }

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

// Mount API feature routes (each private router applies authedMiddleware: requireAuth + userRateLimit)
app.use('/api/drive', driveRouter);
app.use('/api/favorites', favoritesRouter);
app.use('/api/preferences', preferencesRouter);
app.use('/api/playlist', playlistRouter);
app.use('/api/scan', scanRouter);
app.use('/api/stats', statsRouter);
app.use('/api/search', searchRouter);
app.use('/api/media', mediaRouter);
app.use('/api/duplicates', duplicatesRouter);
app.use('/api/timeline', timelineRouter);
app.use('/api/videos', videosRouter);
app.use('/api/live', liveRouter);
app.use('/api/pipeline', pipelineRouter);
app.use('/api/events', eventsRouter);
app.use('/api/jobs', jobsRouter);
app.use('/api/ml-catalog', mlCatalogRouter);

// Serve built Vite frontend in production
app.use(express.static(FRONTEND_DIST_DIR));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint não encontrado' });
  }
  res.sendFile(path.join(FRONTEND_DIST_DIR, 'index.html'), (err) => {
    if (err) {
      next();
    }
  });
});

export default app;
