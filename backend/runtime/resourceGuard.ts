import fs from 'node:fs';
import path from 'node:path';

export type WorkerPoolName = 'io' | 'cpu' | 'db';
export type JobPriorityBand = 'urgent' | 'normal' | 'low';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), '.data');
const WAL_PATH = path.join(DATA_DIR, 'gallery.db-wal');

class ResourceGuard {
  private activeMediaStreams = 0;
  private lastActivityAt = Date.now();
  private readonly userActivityMap = new Map<string, number>();
  private driveBackoffUntil = 0;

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
  }

  getWalSizeMB(): number {
    try {
      if (!fs.existsSync(WAL_PATH)) return 0;
      const bytes = fs.statSync(WAL_PATH).size;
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

    // Low priority background work yields to live streaming and user interaction
    if (t.activeMediaStreams > 0) {
      return { allowed: false, reason: 'active_media_stream' };
    }
    if (t.rssMB >= 500) {
      return { allowed: false, reason: 'high_rss_low' };
    }
    if (t.idleSeconds < 15) {
      return { allowed: false, reason: 'user_active' };
    }

    return { allowed: true };
  }
}

export const resourceGuard = new ResourceGuard();
