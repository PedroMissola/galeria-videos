import type { Request, Response, NextFunction } from 'express';

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
];

export function getTrustedOrigins(): string[] {
  const origins = new Set<string>();
  const envUrls = [process.env.BETTER_AUTH_URL, process.env.APP_URL];
  for (const raw of envUrls) {
    if (!raw) continue;
    try {
      origins.add(new URL(raw).origin);
    } catch {
      // Ignore malformed env URL
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    for (const o of DEFAULT_DEV_ORIGINS) {
      origins.add(o);
    }
  }
  return Array.from(origins);
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https://*.googleusercontent.com https://drive.google.com; media-src 'self' blob:; connect-src 'self' https://www.googleapis.com; frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
  );
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  const trusted = getTrustedOrigins();

  if (origin && trusted.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Range');
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfOriginCheck(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  // Better Auth handles its own CSRF/state validation on /api/auth/*
  const fullPath = (req.originalUrl || '').split('?')[0];
  if (fullPath.startsWith('/api/auth/') || req.path.startsWith('/auth/')) {
    return next();
  }

  const trusted = getTrustedOrigins();
  const origin = req.headers.origin;
  if (origin) {
    if (!trusted.includes(origin)) {
      return res.status(403).json({ error: 'Origem não autorizada (CSRF check)' });
    }
    return next();
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (trusted.includes(refOrigin)) {
        return next();
      }
    } catch {
      // Fall through to rejection
    }
    return res.status(403).json({ error: 'Referer não autorizado (CSRF check)' });
  }

  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite === 'same-origin') {
    return next();
  }

  // Allow non-browser same-host requests only in development when no Origin/Referer is sent
  if (process.env.NODE_ENV !== 'production') {
    return next();
  }

  return res.status(403).json({ error: 'Cabeçalho Origin ausente (CSRF check)' });
}
