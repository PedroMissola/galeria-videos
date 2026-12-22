import { fork, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Processo dedicado à entrega de vídeo.
 *
 * A API principal continua responsável por autenticação, banco e token; o worker
 * só faz o trabalho pesado (fetch no Drive, buffer de jitter, cache de prefixo).
 * Se o worker não estiver pronto, a API atende o stream no próprio processo.
 */
class MediaWorkerHost {
  private child: ChildProcess | null = null;
  private port = 0;
  private secret = '';
  private mainPort = 0;
  private restartAttempt = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private stopping = false;

  start(mainPort: number): void {
    this.mainPort = mainPort;
    this.secret = crypto.randomBytes(24).toString('hex');
    this.stopping = false;
    this.spawn();
  }

  private spawn(): void {
    const ext = path.extname(__filename);
    const workerPath = path.join(__dirname, '..', `mediaWorker${ext}`);
    const execArgv = ext === '.ts' ? ['--import', 'tsx'] : [];

    let child: ChildProcess;
    try {
      child = fork(workerPath, [], {
        env: {
          ...process.env,
          MEDIA_WORKER_SECRET: this.secret,
          MAIN_PORT: String(this.mainPort),
        },
        execArgv,
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      });
    } catch (err) {
      logger.warn('Falha ao iniciar o media worker', { error: (err as Error).message });
      this.scheduleRestart();
      return;
    }

    this.child = child;

    child.on('message', (msg: any) => {
      if (msg?.type === 'ready' && typeof msg.port === 'number') {
        this.port = msg.port;
        this.restartAttempt = 0;
        logger.info('Media worker pronto', { port: msg.port });
      }
    });

    child.on('error', (err) => {
      logger.warn('Media worker erro', { error: err.message });
    });

    child.on('exit', (code, signal) => {
      this.port = 0;
      this.child = null;
      if (this.stopping) return;
      logger.warn('Media worker encerrado, reiniciando', { code, signal });
      this.scheduleRestart();
    });
  }

  private scheduleRestart(): void {
    if (this.stopping || this.restartTimer) return;
    this.restartAttempt += 1;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.restartAttempt - 1, 5));
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.stopping) this.spawn();
    }, delay);
    this.restartTimer.unref?.();
  }

  isReady(): boolean {
    return this.port > 0;
  }

  getPort(): number {
    return this.port;
  }

  getSecret(): string {
    return this.secret;
  }

  stop(): void {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.child?.kill('SIGTERM');
    this.child = null;
    this.port = 0;
  }

  getStats(): Promise<any | null> {
    if (!this.port) return Promise.resolve(null);
    return new Promise((resolve) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: this.port,
          path: '/stats',
          method: 'GET',
          headers: { 'x-internal-secret': this.secret },
          timeout: 2000,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            try {
              resolve(JSON.parse(body));
            } catch {
              resolve(null);
            }
          });
        },
      );
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
      req.end();
    });
  }
}

export const mediaWorkerHost = new MediaWorkerHost();
