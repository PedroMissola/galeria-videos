import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { classifyVideoSpecs } from '../services/taxonomy.js';
import { classifyVideoMetadata } from '../services/videoClassifier.js';
import { logger } from '../utils/logger.js';
import type { CpuClassifyInputItem, CpuClassifyOutputItem } from './cpuWorker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const IDLE_TIMEOUT_MS = 60_000;

class CpuPool {
  private worker: Worker | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private readonly pending = new Map<
    string,
    { resolve: (r: CpuClassifyOutputItem[]) => void; reject: (e: Error) => void }
  >();

  private resetIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0 && this.worker) {
        this.terminate();
      }
    }, IDLE_TIMEOUT_MS);
    this.idleTimer.unref();
  }

  private getOrCreateWorker(): Worker | null {
    if (this.worker) {
      this.resetIdleTimer();
      return this.worker;
    }

    const jsPath = path.join(__dirname, 'cpuWorker.js');
    if (!fs.existsSync(jsPath)) {
      return null;
    }

    try {
      const w = new Worker(jsPath);
      w.on('message', (msg: { taskId: string; results?: CpuClassifyOutputItem[]; error?: string }) => {
        const entry = this.pending.get(msg.taskId);
        if (!entry) return;
        this.pending.delete(msg.taskId);
        if (msg.error) {
          entry.reject(new Error(msg.error));
        } else {
          entry.resolve(msg.results || []);
        }
        this.resetIdleTimer();
      });
      w.on('error', (err) => {
        logger.warn('CPU worker thread error, falling back to inline chunked mode', {
          error: err.message,
        });
        this.rejectAll(err);
        this.worker = null;
      });
      w.on('exit', (code) => {
        if (this.worker === w) {
          this.worker = null;
        }
        if (this.pending.size > 0) {
          this.rejectAll(new Error(`CPU worker exited unexpectedly (code ${code})`));
        }
      });

      this.worker = w;
      this.resetIdleTimer();
      return w;
    } catch {
      return null;
    }
  }

  private rejectAll(err: Error) {
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  async classifyBatch(items: CpuClassifyInputItem[]): Promise<CpuClassifyOutputItem[]> {
    if (items.length === 0) return [];

    const worker = this.getOrCreateWorker();
    if (worker) {
      try {
        return await new Promise<CpuClassifyOutputItem[]>((resolve, reject) => {
          const taskId = crypto.randomUUID();
          this.pending.set(taskId, { resolve, reject });
          worker.postMessage({ taskId, items });
        });
      } catch {
        // Fallback to chunked inline execution below
      }
    }

    // Cooperative event-loop-friendly fallback (for dev mode before build or worker unavailability)
    const results: CpuClassifyOutputItem[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      results.push({
        id: item.id,
        specs: classifyVideoSpecs(item.name, item.width, item.height),
        meta: classifyVideoMetadata(item.name),
      });
      if (i > 0 && i % 200 === 0) {
        await new Promise((r) => setImmediate(r));
      }
    }
    return results;
  }

  isActive(): boolean {
    return this.worker !== null;
  }

  terminate(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.rejectAll(new Error('CPU worker terminated'));
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      try {
        w.terminate();
      } catch {}
    }
  }
}

export const cpuPool = new CpuPool();
