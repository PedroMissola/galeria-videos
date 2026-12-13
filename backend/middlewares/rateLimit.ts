import type { Request, Response, NextFunction } from 'express';
import type { AuthedRequest } from '../auth/auth.js';

interface RateRecord {
  count: number;
  resetAt: number;
}

const MAX_BUCKET_ENTRIES = 2000;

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

const scanBucket = new BoundedRateBucket(60_000, 6);
const mediaBucket = new BoundedRateBucket(60_000, 600);
const generalBucket = new BoundedRateBucket(60_000, 180);
const authBucket = new BoundedRateBucket(60_000, 60);
const publicLiveBucket = new BoundedRateBucket(60_000, 300);

setInterval(() => {
  const now = Date.now();
  scanBucket.prune(now);
  mediaBucket.prune(now);
  generalBucket.prune(now);
  authBucket.prune(now);
  publicLiveBucket.prune(now);
}, 120_000).unref();

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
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
  const result = publicLiveBucket.check(getClientIp(req));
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
