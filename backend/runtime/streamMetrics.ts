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

export interface RebufferEntry {
  videoId: string;
  durationMs: number;
  at: number;
}

const MAX_RECENT = 20;
const MAX_REBUFFER_VIDEOS = 50;

class StreamMetrics {
  private activeCount = 0;
  private totalStreams = 0;
  private totalDrops = 0;
  private ttfbSumMs = 0;
  private ttfbSamples = 0;
  private totalBytes = 0;
  private readonly recent: StreamSummaryEntry[] = [];
  private rebufferEvents = 0;
  private rebufferTotalMs = 0;
  private rebufferMaxMs = 0;
  private readonly recentRebuffers: RebufferEntry[] = [];
  private readonly rebufferByVideo = new Map<string, { events: number; totalMs: number }>();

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

  /** Registra um travamento reportado pelo player (tempo parado até voltar a tocar). */
  recordRebuffer(videoId: string, durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return;

    this.rebufferEvents += 1;
    this.rebufferTotalMs += durationMs;
    if (durationMs > this.rebufferMaxMs) this.rebufferMaxMs = durationMs;

    const entry: RebufferEntry = {
      videoId,
      durationMs: Math.round(durationMs),
      at: Math.floor(Date.now() / 1000),
    };
    this.recentRebuffers.unshift(entry);
    if (this.recentRebuffers.length > MAX_RECENT) this.recentRebuffers.length = MAX_RECENT;

    const agg = this.rebufferByVideo.get(videoId) ?? { events: 0, totalMs: 0 };
    agg.events += 1;
    agg.totalMs += durationMs;
    this.rebufferByVideo.set(videoId, agg);
    if (this.rebufferByVideo.size > MAX_REBUFFER_VIDEOS) {
      const oldest = this.rebufferByVideo.keys().next().value;
      if (oldest !== undefined) this.rebufferByVideo.delete(oldest);
    }

    logger.info('Media rebuffer', { ...entry });
  }

  getRebufferSnapshot() {
    const topVideos = [...this.rebufferByVideo.entries()]
      .map(([videoId, agg]) => ({
        videoId,
        events: agg.events,
        totalMs: Math.round(agg.totalMs),
        avgMs: Math.round(agg.totalMs / agg.events),
      }))
      .sort((a, b) => b.totalMs - a.totalMs)
      .slice(0, 10);

    return {
      events: this.rebufferEvents,
      totalMs: Math.round(this.rebufferTotalMs),
      maxMs: Math.round(this.rebufferMaxMs),
      avgMs:
        this.rebufferEvents > 0 ? Math.round(this.rebufferTotalMs / this.rebufferEvents) : null,
      recent: [...this.recentRebuffers],
      topVideos,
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
