import type { Response, NextFunction } from 'express';
import type { AuthedRequest } from '../auth.js';

interface RateRecord {
  count: number;
  resetAt: number;
}

const scanLimits = new Map<string, RateRecord>();
const generalLimits = new Map<string, RateRecord>();

// Clean expired records every 2 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, record] of scanLimits.entries()) {
    if (record.resetAt <= now) scanLimits.delete(key);
  }
  for (const [key, record] of generalLimits.entries()) {
    if (record.resetAt <= now) generalLimits.delete(key);
  }
}, 120000).unref();

export function userRateLimit(req: AuthedRequest, res: Response, next: NextFunction) {
  const sub = req.user?.sub;
  if (!sub) return next();

  const now = Date.now();
  const isScan = req.path.startsWith('/scan') && req.method === 'POST';

  if (isScan) {
    let rec = scanLimits.get(sub);
    if (!rec || rec.resetAt <= now) {
      rec = { count: 1, resetAt: now + 60000 };
      scanLimits.set(sub, rec);
    } else {
      rec.count++;
      if (rec.count > 1) {
        const retryAfterSec = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
        res.setHeader('Retry-After', retryAfterSec);
        return res.status(429).json({
          error: 'Limite de varredura excedido. Aguarde antes de solicitar nova varredura.',
          retryAfter: retryAfterSec,
        });
      }
    }
  } else {
    let rec = generalLimits.get(sub);
    if (!rec || rec.resetAt <= now) {
      rec = { count: 1, resetAt: now + 60000 };
      generalLimits.set(sub, rec);
    } else {
      rec.count++;
      if (rec.count > 100) {
        const retryAfterSec = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
        res.setHeader('Retry-After', retryAfterSec);
        return res.status(429).json({
          error: 'Muitas requisições. Limite de 100 requisições por minuto atingido.',
          retryAfter: retryAfterSec,
        });
      }
    }
  }

  next();
}
