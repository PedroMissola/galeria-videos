import type { Request, Response, NextFunction } from 'express';
import { db } from './db.js';
import { logger } from './logger.js';
import type { AuthedUser } from './types.js';

export interface AuthedRequest extends Request {
  user?: AuthedUser;
  accessToken?: string;
}

interface CacheEntry {
  user: AuthedUser;
  expiresAt: number;
}

const tokenCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or malformed Authorization header' });
  }

  const token = header.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Empty bearer token' });
  }

  // Check in-memory cache first
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    req.user = cached.user;
    req.accessToken = token;
    return next();
  }

  try {
    const tokenInfoRes = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(token)}`,
    );

    if (!tokenInfoRes.ok) {
      tokenCache.delete(token);
      return res.status(401).json({ error: 'Invalid or expired Google token' });
    }

    const tokenData = (await tokenInfoRes.json()) as {
      sub?: string;
      email?: string;
      aud?: string;
      azp?: string;
      scope?: string;
      error_description?: string;
    };

    const sub = tokenData.sub;
    if (!sub) {
      return res.status(401).json({ error: 'Google token does not contain a subject (sub)' });
    }

    // Validate client ID if configured
    const expectedClientId = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
    if (expectedClientId) {
      const match = tokenData.aud === expectedClientId || tokenData.azp === expectedClientId;
      if (!match) {
        logger.warn('Token audience mismatch', {
          tokenAud: tokenData.aud,
          tokenAzp: tokenData.azp,
          expected: expectedClientId,
        });
        return res.status(401).json({ error: 'Token audience does not match GOOGLE_CLIENT_ID' });
      }
    }

    let email = tokenData.email || undefined;
    let name: string | undefined;
    let picture: string | undefined;

    // Fetch user profile metadata from userinfo endpoint
    try {
      const userinfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(3000),
      });
      if (userinfoRes.ok) {
        const uInfo = (await userinfoRes.json()) as {
          name?: string;
          picture?: string;
          email?: string;
        };
        if (uInfo.name) name = uInfo.name;
        if (uInfo.picture) picture = uInfo.picture;
        if (uInfo.email && !email) email = uInfo.email;
      }
    } catch {
      // Non-fatal: continue with sub and email from tokeninfo
    }

    // Upsert into SQLite
    db.prepare(
      `INSERT INTO users (sub, email, display_name, photo_url)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET
         email        = COALESCE(excluded.email, users.email),
         display_name = COALESCE(excluded.display_name, users.display_name),
         photo_url    = COALESCE(excluded.photo_url, users.photo_url),
         updated_at   = unixepoch()`,
    ).run(sub, email ?? null, name ?? null, picture ?? null);

    const user: AuthedUser = {
      sub,
      email,
      name,
      picture,
    };

    tokenCache.set(token, {
      user,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    req.user = user;
    req.accessToken = token;
    return next();
  } catch (err) {
    logger.error('Failed to verify Google access token', {
      error: (err as Error).message,
    });
    return res.status(401).json({ error: 'Token verification failed' });
  }
}