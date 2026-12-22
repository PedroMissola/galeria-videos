import type { Request, Response, NextFunction } from 'express';
import type { AuthedRequest } from '../auth/auth.js';

interface RateRecord {
  count: number;
  resetAt: number;
}

const MAX_BUCKET_ENTRIES = 2000;

function envLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

class BoundedRateBucket {
  private readonly store = new Map<string, RateRecord>();

  constructor(
    private readonly windowMs: number,
    private readonly maxRequests: number,
  ) {}

  check(key: string): { allowed: boolean; retryAfter: number } {
    const now = Date.now();
    const existing = this.store.get(key);

    if (!existing || existing.resetAt <= now) {
      if (this.store.size >= MAX_BUCKET_ENTRIES) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
      this.store.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, retryAfter: 0 };
    }

    existing.count += 1;
    // Refresh insertion order for basic LRU behavior
    this.store.delete(key);
    this.store.set(key, existing);

    if (existing.count > this.maxRequests) {
      const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { allowed: false, retryAfter };
    }

    return { allowed: true, retryAfter: 0 };
  }

  prune(now: number) {
    for (const [key, record] of this.store.entries()) {
      if (record.resetAt <= now) {
        this.store.delete(key);
      }
    }
  }
}

const scanBucket = new BoundedRateBucket(60_000, envLimit('SCAN_RATE_LIMIT_PER_MIN', 6));
const mediaBucket = new BoundedRateBucket(60_000, envLimit('MEDIA_RATE_LIMIT_PER_MIN', 1200));
const generalBucket = new BoundedRateBucket(60_000, envLimit('GENERAL_RATE_LIMIT_PER_MIN', 300));
const authBucket = new BoundedRateBucket(60_000, envLimit('AUTH_RATE_LIMIT_PER_MIN', 60));
const publicLiveBucket = new BoundedRateBucket(60_000, envLimit('LIVE_RATE_LIMIT_PER_MIN', 1200));

setInterval(() => {
  const now = Date.now();
  scanBucket.prune(now);
  mediaBucket.prune(now);
  generalBucket.prune(now);
  authBucket.prune(now);
  publicLiveBucket.prune(now);
}, 120_000).unref();

function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function ipAuthRateLimit(req: Request, res: Response, next: NextFunction) {
  const result = authBucket.check(getClientIp(req));
  if (!result.allowed) {
    res.setHeader('Retry-After', result.retryAfter);
    return res.status(429).json({
      error: 'Muitas tentativas de autenticação. Aguarde antes de tentar novamente.',
      retryAfter: result.retryAfter,
    });
  }
  next();
}

export function ipPublicRateLimit(req: Request, res: Response, next: NextFunction) {
  // Bucket por IP + canal: um canal com polling intenso não consome a cota dos outros
  const channel = typeof req.params?.channel === 'string' ? req.params.channel : '';
  const result = publicLiveBucket.check(`${getClientIp(req)}:${channel}`);
  if (!result.allowed) {
    res.setHeader('Retry-After', result.retryAfter);
    return res.status(429).json({
      error: 'Limite de requisições públicas excedido.',
      retryAfter: result.retryAfter,
    });
  }
  next();
}

/**
 * Must run AFTER requireAuth so req.user.id is populated.
 */
export function userRateLimit(req: AuthedRequest, res: Response, next: NextFunction) {
  const identity = req.user?.id || req.user?.sub || getClientIp(req);
  const fullPath = `${req.baseUrl || ''}${req.path || ''}`;

  if (fullPath.startsWith('/api/scan') && req.method === 'POST') {
    const result = scanBucket.check(identity);
    if (!result.allowed) {
      res.setHeader('Retry-After', result.retryAfter);
      return res.status(429).json({
        error: 'Limite de varredura excedido. Aguarde antes de solicitar nova varredura.',
        retryAfter: result.retryAfter,
      });
    }
    return next();
  }

  if (fullPath.startsWith('/api/media')) {
    const result = mediaBucket.check(identity);
    if (!result.allowed) {
      res.setHeader('Retry-After', result.retryAfter);
      return res.status(429).json({
        error: 'Limite de requisições de mídia atingido.',
        retryAfter: result.retryAfter,
      });
    }
    return next();
  }

  const result = generalBucket.check(identity);
  if (!result.allowed) {
    res.setHeader('Retry-After', result.retryAfter);
    return res.status(429).json({
      error: 'Muitas requisições. Limite por minuto atingido.',
      retryAfter: result.retryAfter,
    });
  }

  next();
}
