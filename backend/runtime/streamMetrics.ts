import { logger } from '../utils/logger.js';

export type StreamEndReason =
  | 'completed'
  | 'client_closed'
  | 'timeout'
  | 'drive_error'
  | 'auth_error'
  | 'circuit_open'
  | 'stream_limit'
  | 'unknown';

export interface StreamSummaryEntry {
  videoId: string;
  status: number;
  reason: StreamEndReason;
  ttfbMs: number | null;
  bytes: number;
  durationMs: number;
  at: number;
}

export interface StreamHandle {
  markFirstByte(): void;
  addBytes(bytes: number): void;
  finish(reason: StreamEndReason, status: number): void;
}

const MAX_RECENT = 20;

class StreamMetrics {
  private activeCount = 0;
  private totalStreams = 0;
  private totalDrops = 0;
  private ttfbSumMs = 0;
  private ttfbSamples = 0;
  private totalBytes = 0;
  private readonly recent: StreamSummaryEntry[] = [];

  begin(videoId: string): StreamHandle {
    const startedAt = Date.now();
    let firstByteAt: number | null = null;
    let bytes = 0;
    let finished = false;

    this.activeCount += 1;
    this.totalStreams += 1;

    return {
      markFirstByte: () => {
        if (firstByteAt === null) firstByteAt = Date.now();
      },
      addBytes: (n: number) => {
        if (n > 0) bytes += n;
      },
      finish: (reason: StreamEndReason, status: number) => {
        if (finished) return;
        finished = true;

        const now = Date.now();
        const durationMs = now - startedAt;
        const ttfbMs = firstByteAt !== null ? firstByteAt - startedAt : null;

        this.activeCount = Math.max(0, this.activeCount - 1);
        this.totalBytes += bytes;
        if (ttfbMs !== null) {
          this.ttfbSumMs += ttfbMs;
          this.ttfbSamples += 1;
        }
        if (reason !== 'completed') this.totalDrops += 1;

        const entry: StreamSummaryEntry = {
          videoId,
          status,
          reason,
          ttfbMs,
          bytes,
          durationMs,
          at: Math.floor(now / 1000),
        };
        this.recent.unshift(entry);
        if (this.recent.length > MAX_RECENT) this.recent.length = MAX_RECENT;

        if (reason === 'completed' || reason === 'client_closed') {
          logger.info('Media stream finished', { ...entry });
        } else {
          logger.warn('Media stream ended abnormally', { ...entry });
        }
      },
    };
  }

  getSnapshot() {
    return {
      active: this.activeCount,
      total: this.totalStreams,
      drops: this.totalDrops,
      avgTtfbMs: this.ttfbSamples > 0 ? Math.round(this.ttfbSumMs / this.ttfbSamples) : null,
      totalBytes: this.totalBytes,
      recent: [...this.recent],
    };
  }
}

export const streamMetrics = new StreamMetrics();
