import { getValidDriveAccessToken } from './driveAuth.js';
import { logger } from '../utils/logger.js';
import { resourceGuard } from '../runtime/resourceGuard.js';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';

export interface DriveApiFetchOptions {
  userId: string;
  path: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new Error('AbortError'));
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function driveApiJson<T = any>({
  userId,
  path,
  signal,
  timeoutMs = 15_000,
  maxRetries = 3,
}: DriveApiFetchOptions): Promise<T> {
  const url = path.startsWith('http') ? path : `${DRIVE_API_BASE}${path}`;
  let attempt = 0;
  let forceRefresh = false;
  let refreshedOn401 = false;

  while (true) {
    if (signal?.aborted) {
      throw new Error('AbortError');
    }

    const token = await getValidDriveAccessToken(userId, forceRefresh);
    forceRefresh = false;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const onOuterAbort = () => controller.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });

    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });

      if (res.status === 401 && !refreshedOn401) {
        refreshedOn401 = true;
        forceRefresh = true;
        continue;
      }

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfterHeader = res.headers.get('retry-after');
        const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 0;
        const backoffMs = Math.max(retryAfterMs, 1000 * Math.pow(2, attempt)) + Math.floor(Math.random() * 400);
        resourceGuard.reportDriveBackoff(backoffMs);
        attempt += 1;
        logger.warn('Google Drive API transient error, retrying', {
          status: res.status,
          attempt,
          backoffMs,
        });
        await sleep(backoffMs, signal);
        continue;
      }

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        const err = new Error(`Google Drive API (${res.status}): ${res.statusText} ${bodyText}`.trim());
        (err as any).status = res.status;
        throw err;
      }

      return (await res.json()) as T;
    } catch (err: any) {
      if (signal?.aborted) {
        throw new Error('AbortError');
      }
      const isNetworkOrTimeout =
        err?.name === 'AbortError' ||
        err?.code === 'ECONNRESET' ||
        err?.code === 'ETIMEDOUT';

      if (isNetworkOrTimeout && attempt < maxRetries) {
        attempt += 1;
        const backoffMs = 1000 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 300);
        await sleep(backoffMs, signal);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }
}
