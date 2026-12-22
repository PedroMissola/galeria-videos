import fs from 'node:fs';
import { DB_WAL_PATH } from '../config/paths.js';

export type WorkerPoolName = 'io' | 'cpu' | 'db';
export type JobPriorityBand = 'urgent' | 'normal' | 'low';

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

// Jobs de baixa prioridade podem rodar junto com o streaming, desde que haja folga:
// no máximo este número de streams ativos e memória abaixo da faixa de baixa prioridade.
const LOW_PRIORITY_MAX_STREAMS = envInt('LOW_PRIORITY_MAX_ACTIVE_STREAMS', 4);
const LOW_PRIORITY_RSS_MB = envInt('LOW_PRIORITY_RSS_MB', 500);

class ResourceGuard {
  private activeMediaStreams = 0;
  private lastActivityAt = Date.now();
  private readonly userActivityMap = new Map<string, number>();
  private driveBackoffUntil = 0;
  private readonly backoffListeners = new Set<(delayMs: number) => void>();

  onDriveBackoff(listener: (delayMs: number) => void): void {
    this.backoffListeners.add(listener);
  }

  beginStream(): void {
    this.activeMediaStreams += 1;
    this.lastActivityAt = Date.now();
  }

  endStream(): void {
    this.activeMediaStreams = Math.max(0, this.activeMediaStreams - 1);
  }

  markActivity(userId?: string): void {
    const now = Date.now();
    this.lastActivityAt = now;
    if (userId) {
      if (this.userActivityMap.size > 500 && !this.userActivityMap.has(userId)) {
        const oldest = this.userActivityMap.keys().next().value;
        if (oldest) this.userActivityMap.delete(oldest);
      }
      this.userActivityMap.set(userId, now);
    }
  }

  getUserLastActivity(userId: string): number {
    return this.userActivityMap.get(userId) ?? 0;
  }

  reportDriveBackoff(delayMs: number): void {
    const target = Date.now() + Math.max(1000, Math.min(delayMs, 120_000));
    if (target > this.driveBackoffUntil) {
      this.driveBackoffUntil = target;
    }
    for (const listener of this.backoffListeners) {
      try {
        listener(delayMs);
      } catch {
        // um listener não pode quebrar o guard
      }
    }
  }

  getDriveBackoffRemainingMs(): number {
    return Math.max(0, this.driveBackoffUntil - Date.now());
  }

  getActiveStreams(): number {
    return this.activeMediaStreams;
  }

  getWalSizeMB(): number {
    try {
      if (!fs.existsSync(DB_WAL_PATH)) return 0;
      const bytes = fs.statSync(DB_WAL_PATH).size;
      return +(bytes / (1024 * 1024)).toFixed(2);
    } catch {
      return 0;
    }
  }

  getTelemetry() {
    const mem = process.memoryUsage();
    const now = Date.now();
    return {
      rssMB: +(mem.rss / (1024 * 1024)).toFixed(1),
      heapUsedMB: +(mem.heapUsed / (1024 * 1024)).toFixed(1),
      activeMediaStreams: this.activeMediaStreams,
      idleSeconds: Math.floor((now - this.lastActivityAt) / 1000),
      walSizeMB: this.getWalSizeMB(),
      driveBackoffRemainingMs: Math.max(0, this.driveBackoffUntil - now),
    };
  }

  canDispatch(
    pool: WorkerPoolName,
    priority: JobPriorityBand | number,
  ): { allowed: boolean; reason?: string } {
    const band: JobPriorityBand =
      typeof priority === 'number'
        ? priority >= 80
          ? 'urgent'
          : priority >= 40
            ? 'normal'
            : 'low'
        : priority;

    const t = this.getTelemetry();

    if (pool === 'io' && t.driveBackoffRemainingMs > 0) {
      return { allowed: false, reason: 'drive_backoff' };
    }

    if (band === 'urgent') {
      if (t.rssMB >= 660) return { allowed: false, reason: 'high_rss_urgent' };
      return { allowed: true };
    }

    if (band === 'normal') {
      if (t.rssMB >= 560) return { allowed: false, reason: 'high_rss_normal' };
      return { allowed: true };
    }

    // Low priority background work can run alongside live streaming while there is
    // headroom: a few streams at most and memory below the low band. It only yields
    // to user interaction when no stream is active.
    if (t.rssMB >= LOW_PRIORITY_RSS_MB) {
      return { allowed: false, reason: 'high_rss_low' };
    }
    if (t.activeMediaStreams > LOW_PRIORITY_MAX_STREAMS) {
      return { allowed: false, reason: 'active_media_stream' };
    }
    if (t.activeMediaStreams === 0 && t.idleSeconds < 15) {
      return { allowed: false, reason: 'user_active' };
    }

    return { allowed: true };
  }
}

export const resourceGuard = new ResourceGuard();
