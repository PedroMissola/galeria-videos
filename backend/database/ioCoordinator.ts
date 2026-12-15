import type Database from 'better-sqlite3';
import { db, getReadDb } from './db.js';
import type { DbReadWriteMetrics } from './enterpriseSchema.js';
import { logger } from '../utils/logger.js';

export type WritePriority = 'urgent' | 'normal' | 'low';

const PRIORITY_VALUES: Record<WritePriority, number> = {
  urgent: 100,
  normal: 50,
  low: 10,
};

const MAX_STMT_CACHE_PER_CONN = 250;
const SLOW_QUERY_THRESHOLD_MS = 50;
const MAX_BUSY_RETRIES = 4;

const stmtCache = new WeakMap<Database.Database, Map<string, Database.Statement>>();

export function getCachedStmt(
  conn: Database.Database,
  sql: string,
): Database.Statement {
  let map = stmtCache.get(conn);
  if (!map) {
    map = new Map();
    stmtCache.set(conn, map);
  }
  const cached = map.get(sql);
  if (cached) return cached;

  if (map.size >= MAX_STMT_CACHE_PER_CONN) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }
  const compiled = conn.prepare(sql);
  map.set(sql, compiled);
  return compiled;
}

function isSqliteBusyOrLocked(err: unknown): boolean {
  const code = String((err as any)?.code || '');
  const msg = String((err as any)?.message || '');
  return (
    code.startsWith('SQLITE_BUSY') ||
    code.startsWith('SQLITE_LOCKED') ||
    msg.includes('database is locked') ||
    msg.includes('SQLITE_BUSY')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface WriteQueueItem<T = unknown> {
  label: string;
  priority: number;
  seq: number;
  fn: (writer: Database.Database, stmt: (sql: string) => Database.Statement) => T;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

class IoCoordinator {
  private readonly writeQueue: WriteQueueItem<any>[] = [];
  private activeWrite = false;
  private seqCounter = 0;
  private drainWaiters: Array<() => void> = [];

  private totalReads = 0;
  private readLatencySumMs = 0;
  private totalWrites = 0;
  private writeLatencySumMs = 0;
  private maxWriteMs = 0;
  private busyRetries = 0;
  private slowQueriesCount = 0;
  private readonly recentSlowQueries: Array<{ label: string; durationMs: number; at: number }> = [];

  private recordSlowQuery(label: string, durationMs: number) {
    this.slowQueriesCount += 1;
    this.recentSlowQueries.unshift({
      label,
      durationMs: +durationMs.toFixed(1),
      at: Math.floor(Date.now() / 1000),
    });
    if (this.recentSlowQueries.length > 10) {
      this.recentSlowQueries.length = 10;
    }
    logger.warn('Slow SQLite query detected', {
      label,
      durationMs: +durationMs.toFixed(1),
    });
  }

  /**
   * OUT Lane: Concurrent read-only execution using the dedicated readDb connection in WAL mode.
   */
  dbRead<T>(
    label: string,
    fn: (readConn: Database.Database, stmt: (sql: string) => Database.Statement) => T,
  ): T {
    const start = performance.now();
    let lastErr: unknown;

    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        const readConn = getReadDb();
        const result = fn(readConn, (sql) => getCachedStmt(readConn, sql));
        const durationMs = performance.now() - start;
        this.totalReads += 1;
        this.readLatencySumMs += durationMs;
        if (durationMs >= SLOW_QUERY_THRESHOLD_MS) {
          this.recordSlowQuery(`read:${label}`, durationMs);
        }
        return result;
      } catch (err) {
        lastErr = err;
        if (isSqliteBusyOrLocked(err) && attempt < 2) {
          this.busyRetries += 1;
          continue;
        }
        throw err;
      }
    }

    throw lastErr;
  }

  /**
   * Synchronous IMMEDIATE write with bounded busy retry for small HTTP route mutations.
   */
  writeImmediateSync<T>(
    label: string,
    fn: (writer: Database.Database, stmt: (sql: string) => Database.Statement) => T,
  ): T {
    const start = performance.now();
    const tx = db.transaction(() => fn(db, (sql) => getCachedStmt(db, sql)));

    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        const result = tx.immediate();
        const durationMs = performance.now() - start;
        this.totalWrites += 1;
        this.writeLatencySumMs += durationMs;
        if (durationMs > this.maxWriteMs) this.maxWriteMs = durationMs;
        if (durationMs >= SLOW_QUERY_THRESHOLD_MS * 2) {
          this.recordSlowQuery(`write-sync:${label}`, durationMs);
        }
        return result;
      } catch (err) {
        if (isSqliteBusyOrLocked(err) && attempt < 2) {
          this.busyRetries += 1;
          continue;
        }
        throw err;
      }
    }

    return tx.immediate();
  }

  /**
   * IN Lane: Serialized, prioritized async write queue using BEGIN IMMEDIATE and exponential backoff.
   */
  enqueueWrite<T>(
    label: string,
    fn: (writer: Database.Database, stmt: (sql: string) => Database.Statement) => T,
    opts?: { priority?: WritePriority | number },
  ): Promise<T> {
    const priority =
      typeof opts?.priority === 'number'
        ? opts.priority
        : PRIORITY_VALUES[opts?.priority ?? 'normal'];

    return new Promise<T>((resolve, reject) => {
      this.writeQueue.push({
        label,
        priority,
        seq: ++this.seqCounter,
        fn,
        resolve,
        reject,
      });

      this.writeQueue.sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        return a.seq - b.seq;
      });

      if (!this.activeWrite) {
        this.pumpQueue();
      }
    });
  }

  /**
   * Bulk chunk writer: breaks large arrays into small transactional slices, yielding to the event loop
   * between chunks so HTTP, SSE, and Range video streams remain responsive.
   */
  async writeInChunks<TItem>(
    label: string,
    items: TItem[],
    chunkSize: number,
    processChunk: (
      slice: TItem[],
      writer: Database.Database,
      stmt: (sql: string) => Database.Statement,
    ) => void,
    opts?: { priority?: WritePriority | number; signal?: AbortSignal },
  ): Promise<number> {
    if (items.length === 0) return 0;
    const safeChunk = Math.max(1, chunkSize);
    let processed = 0;

    for (let i = 0; i < items.length; i += safeChunk) {
      if (opts?.signal?.aborted) {
        throw new Error('AbortError');
      }
      const slice = items.slice(i, i + safeChunk);
      await this.enqueueWrite(
        `${label}[${i}:${i + slice.length}]`,
        (writer, stmt) => {
          processChunk(slice, writer, stmt);
        },
        { priority: opts?.priority ?? 'normal' },
      );
      processed += slice.length;
    }

    return processed;
  }

  private async pumpQueue(): Promise<void> {
    if (this.activeWrite) return;
    this.activeWrite = true;

    try {
      while (this.writeQueue.length > 0) {
        const item = this.writeQueue.shift()!;
        await this.executeWriteItem(item);

        // Yield cooperatively so HTTP/SSE/streaming I/O never starves
        if (this.writeQueue.length > 0) {
          await new Promise<void>((r) => setImmediate(r));
        }
      }
    } finally {
      this.activeWrite = false;
      if (this.writeQueue.length === 0 && this.drainWaiters.length > 0) {
        const waiters = this.drainWaiters.splice(0);
        for (const w of waiters) w();
      }
    }
  }

  private async executeWriteItem<T>(item: WriteQueueItem<T>): Promise<void> {
    const start = performance.now();
    const tx = db.transaction(() => item.fn(db, (sql) => getCachedStmt(db, sql)));
    const backoffDelays = [25, 75, 200, 500];

    for (let attempt = 0; attempt <= MAX_BUSY_RETRIES; attempt += 1) {
      try {
        const result = tx.immediate();
        const durationMs = performance.now() - start;
        this.totalWrites += 1;
        this.writeLatencySumMs += durationMs;
        if (durationMs > this.maxWriteMs) this.maxWriteMs = durationMs;
        if (durationMs >= SLOW_QUERY_THRESHOLD_MS * 3) {
          this.recordSlowQuery(`write:${item.label}`, durationMs);
        }
        item.resolve(result);
        return;
      } catch (err) {
        if (isSqliteBusyOrLocked(err) && attempt < MAX_BUSY_RETRIES) {
          this.busyRetries += 1;
          const jitter = Math.floor(Math.random() * 20);
          await sleepMs(backoffDelays[attempt] + jitter);
          continue;
        }
        item.reject(err);
        return;
      }
    }
  }

  async drain(timeoutMs = 4000): Promise<void> {
    if (!this.activeWrite && this.writeQueue.length === 0) return;

    await Promise.race([
      new Promise<void>((resolve) => {
        this.drainWaiters.push(resolve);
      }),
      sleepMs(timeoutMs),
    ]);
  }

  getMetrics(): DbReadWriteMetrics {
    return {
      totalReads: this.totalReads,
      totalWrites: this.totalWrites,
      writeQueueDepth: this.writeQueue.length,
      activeWrite: this.activeWrite,
      busyRetries: this.busyRetries,
      slowQueriesCount: this.slowQueriesCount,
      avgReadMs:
        this.totalReads > 0 ? +(this.readLatencySumMs / this.totalReads).toFixed(2) : 0,
      avgWriteMs:
        this.totalWrites > 0 ? +(this.writeLatencySumMs / this.totalWrites).toFixed(2) : 0,
      maxWriteMs: +this.maxWriteMs.toFixed(2),
      recentSlowQueries: [...this.recentSlowQueries],
    };
  }
}

export const ioCoordinator = new IoCoordinator();
