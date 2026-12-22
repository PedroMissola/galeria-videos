import 'dotenv/config';
import { closeDatabases, migrate } from './database/db.js';
import { ioCoordinator } from './database/ioCoordinator.js';
import { initAuthMigrations } from './auth/auth.js';
import { logger } from './utils/logger.js';
import { startPipelineScheduler, stopPipelineScheduler } from './services/pipelineScheduler.js';
import { recoverInterruptedScanJobs } from './services/driveIndexer.js';
import { jobOrchestrator } from './runtime/jobOrchestrator.js';
import { eventBus } from './runtime/eventBus.js';
import { mediaWorkerHost } from './runtime/mediaWorkerHost.js';
import { streamMetrics } from './runtime/streamMetrics.js';
import { resourceGuard } from './runtime/resourceGuard.js';
import app from './app.js';

// Intervalo do resumo de métricas de mídia no log (0 desliga; padrão 5 minutos)
const MEDIA_METRICS_LOG_MINUTES = (() => {
  const raw = Number(process.env.MEDIA_METRICS_LOG_MINUTES);
  if (!Number.isFinite(raw)) return 5;
  return raw >= 0 ? raw : 5;
})();

import { getHlsStats } from './services/mediaHls.js';
import { getMirrorStats } from './services/mediaMirror.js';

let mediaMetricsTimer: NodeJS.Timeout | null = null;

/**
 * Publica um resumo periódico das transmissões no log do app, para acompanhar
 * TTFB, quedas, cache e faststart sem precisar do health check profundo.
 */
function startMediaMetricsLogger(): void {
  if (MEDIA_METRICS_LOG_MINUTES <= 0 || mediaMetricsTimer) return;

  const emit = async () => {
    try {
      const stats = await mediaWorkerHost.getStats().catch(() => null);
      const streams = stats?.streams ?? streamMetrics.getSnapshot();
      logger.info('Media metrics snapshot', {
        workerReady: mediaWorkerHost.isReady(),
        active: streams.active,
        total: streams.total,
        drops: streams.drops,
        avgTtfbMs: streams.avgTtfbMs,
        totalBytes: streams.totalBytes,
        driveBackoffRemainingMs: resourceGuard.getDriveBackoffRemainingMs(),
        rebuffer: streamMetrics.getRebufferSnapshot(),
        hls: await getHlsStats().catch(() => null),
        mirror: getMirrorStats(),
        mediaCache: stats?.mediaCache
          ? {
              entries: stats.mediaCache.entries,
              totalBytes: stats.mediaCache.totalBytes,
            }
          : null,
        faststart: stats?.faststart
          ? {
              entries: stats.faststart.entries,
              totalBytes: stats.faststart.totalBytes,
              queued: stats.faststart.queued,
              running: stats.faststart.running,
              completed: stats.faststart.completed,
              failed: stats.faststart.failed,
              skipped: stats.faststart.skipped,
              ffmpegAvailable: stats.faststart.ffmpegAvailable,
            }
          : null,
      });
    } catch {
      // Métrica é acessória: nunca derruba o processo
    }
  };

  // Primeiro resumo 60s após o boot, depois a cada intervalo configurado
  const firstTimer = setTimeout(() => {
    void emit();
    mediaMetricsTimer = setInterval(() => void emit(), MEDIA_METRICS_LOG_MINUTES * 60_000);
    mediaMetricsTimer.unref?.();
  }, 60_000);
  firstTimer.unref?.();
  mediaMetricsTimer = firstTimer;
}

// Apply additive SQLite schema migrations
migrate();

const port = Number(process.env.PORT || (process.env.NODE_ENV === 'production' ? 80 : 8080));
const host = '0.0.0.0';

async function bootstrap() {
  await initAuthMigrations();

  const server = app.listen(port, host, () => {
    logger.info(`Server escutando em ${host}:${port}`, {
      port,
      host,
      nodeEnv: process.env.NODE_ENV || 'development',
    });

    jobOrchestrator.start();
    startPipelineScheduler();
    recoverInterruptedScanJobs();
    // Processo dedicado à entrega de vídeo (a API segue leve durante transmissões)
    mediaWorkerHost.start(port);
    startMediaMetricsLogger();
  });

  server.timeout = 60000;
  server.keepAliveTimeout = 35000;
  server.headersTimeout = 40000;

  let isShuttingDown = false;
  function shutdown(signal: string) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info(`Sinal ${signal} recebido, iniciando encerramento gracioso...`, { signal });

    stopPipelineScheduler();
    eventBus.stop();
    if (mediaMetricsTimer) {
      clearInterval(mediaMetricsTimer);
      mediaMetricsTimer = null;
    }
    mediaWorkerHost.stop();

    const forceTimeout = setTimeout(() => {
      logger.error('Encerramento gracioso excedeu tempo limite de 10s, forçando saída');
      process.exit(1);
    }, 10000);
    forceTimeout.unref();

    server.close(() => {
      logger.info('Servidor HTTP encerrado, aguardando jobs ativos e fechando banco SQLite...');
      jobOrchestrator
        .stopAndWait(4000)
        .catch(() => {})
        .then(() => ioCoordinator.drain(4000))
        .catch(() => {})
        .finally(() => {
          closeDatabases();
          logger.info('Banco SQLite fechado com sucesso');
          clearTimeout(forceTimeout);
          process.exit(0);
        });
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.error('Fatal error during server bootstrap', { error: (err as Error).message });
  process.exit(1);
});

export default app;
