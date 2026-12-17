import 'dotenv/config';
import { closeDatabases, migrate } from './database/db.js';
import { ioCoordinator } from './database/ioCoordinator.js';
import { initAuthMigrations } from './auth/auth.js';
import { logger } from './utils/logger.js';
import { startPipelineScheduler, stopPipelineScheduler } from './services/pipelineScheduler.js';
import { recoverInterruptedScanJobs } from './services/driveIndexer.js';
import { jobOrchestrator } from './runtime/jobOrchestrator.js';
import { eventBus } from './runtime/eventBus.js';
import app from './app.js';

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
