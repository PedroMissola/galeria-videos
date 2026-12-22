import { auth } from '../auth/auth.js';
import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

export class DriveAuthError extends Error {
  readonly code = 'DRIVE_RECONNECT_REQUIRED';
  readonly statusCode = 428;

  constructor(message = 'Autorização do Google Drive necessária ou expirada. Reconecte o acesso ao Drive.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export interface DriveAuthStatus {
  connected: boolean;
  hasDriveScope: boolean;
  hasRefreshToken: boolean;
  expiresAt: number | null;
  needsReconnect: boolean;
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

const MAX_CACHE = 50;
const tokenCache = new Map<string, CachedToken>();

function getCachedToken(userId: string): string | null {
  const entry = tokenCache.get(userId);
  if (!entry) return null;
  // 60s safety margin before expiration
  if (entry.expiresAt - 60_000 <= Date.now()) {
    tokenCache.delete(userId);
    return null;
  }
  // Refresh LRU order
  tokenCache.delete(userId);
  tokenCache.set(userId, entry);
  return entry.accessToken;
}

function setCachedToken(userId: string, accessToken: string, expiresAtMs: number) {
  if (tokenCache.size >= MAX_CACHE && !tokenCache.has(userId)) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
  tokenCache.set(userId, { accessToken, expiresAt: expiresAtMs });
}

export function invalidateDriveTokenCache(userId: string) {
  tokenCache.delete(userId);
}

export function getDriveAuthStatus(userId: string): DriveAuthStatus {
  const row = db
    .prepare(
      `SELECT scope, accessToken, refreshToken, accessTokenExpiresAt
       FROM "account"
       WHERE userId = ? AND providerId = 'google'
       LIMIT 1`,
    )
    .get(userId) as
    | {
        scope?: string | null;
        accessToken?: string | null;
        refreshToken?: string | null;
        accessTokenExpiresAt?: number | string | null;
      }
    | undefined;

  if (!row) {
    return {
      connected: false,
      hasDriveScope: false,
      hasRefreshToken: false,
      expiresAt: null,
      needsReconnect: true,
    };
  }

  const scopes = (row.scope || '').split(/[\s,]+/).filter(Boolean);
  const hasDriveScope =
    scopes.includes(DRIVE_SCOPE) ||
    scopes.includes('https://www.googleapis.com/auth/drive');
  const hasRefreshToken = Boolean(row.refreshToken);
  const rawExpires = row.accessTokenExpiresAt
    ? typeof row.accessTokenExpiresAt === 'number'
      ? row.accessTokenExpiresAt
      : Date.parse(String(row.accessTokenExpiresAt))
    : null;
  const expiresAt = rawExpires && !Number.isNaN(rawExpires) ? rawExpires : null;
  const hasValidAccess = Boolean(row.accessToken && (!expiresAt || expiresAt > Date.now() + 30_000));
  const connected = hasDriveScope && (hasRefreshToken || hasValidAccess);

  return {
    connected,
    hasDriveScope,
    hasRefreshToken,
    expiresAt,
    needsReconnect: !connected,
  };
}

const inflightTokenRequests = new Map<string, Promise<string>>();

export type DriveTokenProvider = (userId: string, forceRefresh: boolean) => Promise<string>;
let tokenProviderOverride: DriveTokenProvider | null = null;

/** Permite que o worker de mídia peça o token ao processo principal em vez de falar com o banco. */
export function setDriveTokenProvider(provider: DriveTokenProvider | null): void {
  tokenProviderOverride = provider;
}

async function fetchFreshDriveAccessToken(userId: string): Promise<string> {
  const status = getDriveAuthStatus(userId);
  if (!status.hasDriveScope) {
    throw new DriveAuthError('Escopo de leitura do Google Drive não concedido. Conecte o Google Drive.');
  }

  const accountRow = db
    .prepare(
      `SELECT id FROM "account" WHERE userId = ? AND providerId = 'google' LIMIT 1`,
    )
    .get(userId) as { id: string } | undefined;

  if (!accountRow) {
    throw new DriveAuthError('Conta Google não vinculada. Conecte o Google Drive.');
  }

  try {
    const tokenResult = await auth.api.getAccessToken({
      body: {
        accountId: accountRow.id,
        userId,
      },
    });

    const accessToken = tokenResult?.accessToken;
    if (!accessToken) {
      throw new DriveAuthError('Token do Google Drive indisponível. Reconecte o Google Drive.');
    }

    const expiresAt =
      tokenResult?.accessTokenExpiresAt
        ? new Date(tokenResult.accessTokenExpiresAt).getTime()
        : Date.now() + 50 * 60_000;

    setCachedToken(userId, accessToken, expiresAt);
    return accessToken;
  } catch (err) {
    if (err instanceof DriveAuthError) throw err;
    logger.warn('Failed to retrieve/refresh Google Drive access token', {
      userId,
      error: (err as Error).message,
    });
    throw new DriveAuthError('Sua autorização com o Google Drive expirou ou foi revogada. Reconecte o Drive.');
  }
}

export async function getValidDriveAccessToken(
  userId: string,
  forceRefresh = false,
): Promise<string> {
  if (tokenProviderOverride) return tokenProviderOverride(userId, forceRefresh);

  if (!forceRefresh) {
    const cached = getCachedToken(userId);
    if (cached) return cached;
  } else {
    tokenCache.delete(userId);
  }

  // Single-flight: streams simultâneos com token expirado compartilham um único refresh
  const inflight = inflightTokenRequests.get(userId);
  if (inflight) return inflight;

  const request = fetchFreshDriveAccessToken(userId).finally(() => {
    inflightTokenRequests.delete(userId);
  });
  inflightTokenRequests.set(userId, request);
  return request;
}

export function disconnectDrive(userId: string): void {
  tokenCache.delete(userId);
  db.prepare(
    `UPDATE "account"
     SET accessToken = NULL,
         refreshToken = NULL,
         accessTokenExpiresAt = NULL,
         scope = 'openid email profile',
         updatedAt = ?
     WHERE userId = ? AND providerId = 'google'`,
  ).run(Date.now(), userId);
}
