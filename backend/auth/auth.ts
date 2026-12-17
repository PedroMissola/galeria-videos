import type { Request, Response, NextFunction } from 'express';
import { betterAuth } from 'better-auth';
import { fromNodeHeaders } from 'better-auth/node';
import { getMigrations } from 'better-auth/db/migration';
import { db } from '../database/db.js';
import { reconcileCatalogCounters } from '../database/enterpriseSchema.js';
import { logger } from '../utils/logger.js';
import type { AuthedUser } from '../types/index.js';
import { getTrustedOrigins } from '../middlewares/security.js';
import { userRateLimit } from '../middlewares/rateLimit.js';
import { resourceGuard } from '../runtime/resourceGuard.js';

export interface AuthedRequest extends Request {
  user?: AuthedUser;
}

const isProd = process.env.NODE_ENV === 'production';
const baseURL = process.env.BETTER_AUTH_URL || process.env.APP_URL || 'http://localhost:3000';
const configuredAuthSecret = process.env.BETTER_AUTH_SECRET?.trim();
if (isProd && (!configuredAuthSecret || configuredAuthSecret.length < 32)) {
  throw new Error(
    'FATAL: BETTER_AUTH_SECRET deve estar definido com pelo menos 32 caracteres em NODE_ENV=production.',
  );
}
const authSecret =
  configuredAuthSecret || 'dev-insecure-secret-change-in-production-32chars';

const DOMAIN_USER_TABLES = [
  'root_folders',
  'subfolders',
  'videos',
  'favorites',
  'preferences',
  'ndi_playlist',
  'live_channels',
  'video_pipeline_metadata',
  'drive_sync_state',
  'scan_jobs',
  'catalog_meta',
  'background_jobs',
];

function tableExists(name: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
    .get(name) as { name: string } | undefined;
  return Boolean(row);
}

function isConfiguredAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const raw = process.env.ADMIN_EMAILS;
  if (!raw) return false;
  const normalized = email.trim().toLowerCase();
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(normalized);
}

export function reconcileLegacyUser(userId: string, googleAccountId?: string) {
  if (!userId) return;

  const baUser = db
    .prepare('SELECT id, email, name, image FROM "user" WHERE id = ? LIMIT 1')
    .get(userId) as { id: string; email?: string; name?: string; image?: string } | undefined;

  const existingUser = db
    .prepare('SELECT role FROM users WHERE sub = ? LIMIT 1')
    .get(userId) as { role?: string } | undefined;
  const legacyUser =
    googleAccountId && googleAccountId !== userId
      ? (db.prepare('SELECT role FROM users WHERE sub = ? LIMIT 1').get(googleAccountId) as
          | { role?: string }
          | undefined)
      : undefined;
  const hasAnyAdmin =
    (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number }).c > 0;

  const initialRole: 'admin' | 'user' =
    existingUser?.role === 'admin' ||
    legacyUser?.role === 'admin' ||
    isConfiguredAdminEmail(baUser?.email) ||
    !hasAnyAdmin
      ? 'admin'
      : 'user';

  // Ensure legacy users(sub) row exists for FOREIGN KEY constraints
  db.prepare(
    `INSERT INTO users (sub, email, display_name, photo_url, role)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(sub) DO UPDATE SET
       email        = COALESCE(excluded.email, users.email),
       display_name = COALESCE(excluded.display_name, users.display_name),
       photo_url    = COALESCE(excluded.photo_url, users.photo_url),
       role         = CASE WHEN users.role = 'admin' OR excluded.role = 'admin' THEN 'admin' ELSE users.role END,
       updated_at   = unixepoch()`,
  ).run(
    userId,
    baUser?.email ?? null,
    baUser?.name ?? null,
    baUser?.image ?? null,
    initialRole,
  );

  // If a legacy user existed under googleAccountId !== userId, migrate all domain rows atomically
  if (googleAccountId && googleAccountId !== userId) {
    const legacyRow = db
      .prepare('SELECT sub FROM users WHERE sub = ? LIMIT 1')
      .get(googleAccountId) as { sub: string } | undefined;

    if (legacyRow) {
      db.transaction(() => {
        for (const table of DOMAIN_USER_TABLES) {
          if (!tableExists(table)) continue;
          db.prepare(`UPDATE OR IGNORE "${table}" SET user_id = ? WHERE user_id = ?`).run(
            userId,
            googleAccountId,
          );
          db.prepare(`DELETE FROM "${table}" WHERE user_id = ?`).run(googleAccountId);
        }
        db.prepare('DELETE FROM users WHERE sub = ?').run(googleAccountId);
        reconcileCatalogCounters(db);
      })();
      logger.info('Migrated legacy user data to Better Auth userId', {
        fromSub: googleAccountId,
        toUserId: userId,
      });
    }
  }
}

export const auth = betterAuth({
  database: db,
  baseURL,
  secret: authSecret,
  trustedOrigins: getTrustedOrigins(),
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      scope: [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/drive.readonly',
      ],
      accessType: 'offline',
      prompt: 'select_account consent',
    },
  },
  account: {
    encryptOAuthTokens: true,
    accountLinking: {
      enabled: true,
      trustedProviders: ['google'],
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30, // 30 days
    updateAge: 60 * 60 * 24, // refresh every 24h
    cookieCache: {
      enabled: true,
      maxAge: 300,
    },
  },
  advanced: {
    useSecureCookies: isProd,
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
    },
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          try {
            reconcileLegacyUser(user.id);
          } catch (err) {
            logger.warn('Failed to reconcile user on create', {
              userId: user.id,
              error: (err as Error).message,
            });
          }
        },
      },
    },
    account: {
      update: {
        before: async (account) => {
          // Never overwrite an existing encrypted refreshToken with null/empty
          if (!account.refreshToken) {
            const copy = { ...account };
            delete (copy as any).refreshToken;
            return { data: copy };
          }
          return { data: account };
        },
      },
      create: {
        after: async (account) => {
          if (account.providerId === 'google') {
            try {
              reconcileLegacyUser(account.userId, account.accountId);
            } catch (err) {
              logger.warn('Failed to reconcile legacy Google account', {
                userId: account.userId,
                error: (err as Error).message,
              });
            }
          }
        },
      },
    },
  },
});

export async function initAuthMigrations(): Promise<void> {
  const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(auth.options);
  if (toBeCreated.length > 0 || toBeAdded.length > 0) {
    logger.info('Running Better Auth database migrations', {
      toBeCreated: toBeCreated.map((t) => t.table),
      toBeAdded: toBeAdded.map((t) => t.table),
    });
    await runMigrations();
  }

  // Pre-seed Better Auth "user" table from legacy "users" table preserving id = sub
  try {
    const legacyUsers = db
      .prepare('SELECT sub, email, display_name, photo_url, created_at, updated_at FROM users WHERE email IS NOT NULL')
      .all() as Array<{
      sub: string;
      email: string;
      display_name?: string | null;
      photo_url?: string | null;
      created_at?: number;
      updated_at?: number;
    }>;

    const findByIdOrEmail = db.prepare(
      'SELECT id FROM "user" WHERE id = ? OR LOWER(email) = LOWER(?) LIMIT 1',
    );
    const insertBaUser = db.prepare(
      `INSERT INTO "user" (id, name, email, emailVerified, image, createdAt, updatedAt)
       VALUES (?, ?, ?, 1, ?, ?, ?)`,
    );

    const nowIso = new Date().toISOString();
    for (const u of legacyUsers) {
      const existing = findByIdOrEmail.get(u.sub, u.email) as { id: string } | undefined;
      if (!existing) {
        const createdIso = u.created_at ? new Date(u.created_at * 1000).toISOString() : nowIso;
        const updatedIso = u.updated_at ? new Date(u.updated_at * 1000).toISOString() : nowIso;
        insertBaUser.run(
          u.sub,
          u.display_name || u.email.split('@')[0],
          u.email,
          u.photo_url ?? null,
          createdIso,
          updatedIso,
        );
        logger.info('Pre-linked legacy user to Better Auth', { sub: u.sub, email: u.email });
      }
    }

    // Normalize any integer createdAt/updatedAt in Better Auth "user" table to ISO strings
    const intUsers = db
      .prepare(
        `SELECT id, createdAt, updatedAt FROM "user"
         WHERE typeof(createdAt) = 'integer' OR typeof(updatedAt) = 'integer'`,
      )
      .all() as Array<{ id: string; createdAt: number | string; updatedAt: number | string }>;

    if (intUsers.length > 0) {
      const updBaUser = db.prepare('UPDATE "user" SET createdAt = ?, updatedAt = ? WHERE id = ?');
      for (const row of intUsers) {
        const cIso =
          typeof row.createdAt === 'number'
            ? new Date(row.createdAt > 1e12 ? row.createdAt : row.createdAt * 1000).toISOString()
            : row.createdAt;
        const uIso =
          typeof row.updatedAt === 'number'
            ? new Date(row.updatedAt > 1e12 ? row.updatedAt : row.updatedAt * 1000).toISOString()
            : row.updatedAt;
        updBaUser.run(cIso, uIso, row.id);
      }
      logger.info('Normalized Better Auth user timestamps to ISO strings', { count: intUsers.length });
    }
  } catch (err) {
    logger.warn('Legacy user pre-link check failed', { error: (err as Error).message });
  }
}

export async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user) {
      return res.status(401).json({
        error: 'Não autenticado. Faça login para acessar a galeria.',
        code: 'AUTH_REQUIRED',
      });
    }

    const userRow = db
      .prepare('SELECT role FROM users WHERE sub = ? LIMIT 1')
      .get(session.user.id) as { role?: string } | undefined;
    const role: 'admin' | 'user' =
      userRow?.role === 'admin' || isConfiguredAdminEmail(session.user.email) ? 'admin' : 'user';

    req.user = {
      id: session.user.id,
      sub: session.user.id,
      email: session.user.email,
      name: session.user.name,
      picture: session.user.image ?? undefined,
      role,
    };
    resourceGuard.markActivity(req.user.id);

    return next();
  } catch (err) {
    logger.error('Session verification failed', {
      error: (err as Error).message,
    });
    return res.status(401).json({
      error: 'Sessão inválida ou expirada.',
      code: 'AUTH_REQUIRED',
    });
  }
}

export function requireAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
) {
  if (!req.user) {
    return res.status(401).json({
      error: 'Não autenticado. Faça login para acessar a galeria.',
      code: 'AUTH_REQUIRED',
    });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({
      error: 'Acesso restrito a administradores.',
      code: 'ADMIN_REQUIRED',
    });
  }
  return next();
}

export const authedMiddleware = [requireAuth, userRateLimit];
