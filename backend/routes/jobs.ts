import { Router } from 'express';
import { authedMiddleware, requireAdmin, type AuthedRequest } from '../auth/auth.js';
import { db } from '../database/db.js';
import { jobOrchestrator, type BackgroundJobType } from '../runtime/jobOrchestrator.js';
import type { WorkerPoolName } from '../runtime/resourceGuard.js';

const router = Router();
router.use(...authedMiddleware);

const VALID_TYPES = new Set<BackgroundJobType>([
  'drive-sync',
  'thumb-warm',
  'semantic-classify',
  'fts-rebuild',
  'db-maintenance',
  'db-integrity',
]);

const SYSTEM_JOB_TYPES = new Set<BackgroundJobType>([
  'fts-rebuild',
  'db-maintenance',
  'db-integrity',
]);

const VALID_POOLS = new Set<WorkerPoolName>(['io', 'cpu', 'db']);
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function validateJobTriggerPayload(
  type: BackgroundJobType,
  userId: string,
  body: unknown,
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  if (
    body !== undefined &&
    (typeof body !== 'object' || body === null || Array.isArray(body))
  ) {
    return { ok: false, error: 'Payload inválido: esperado objeto JSON.' };
  }

  const raw = (body ?? {}) as Record<string, unknown>;
  const keys = Object.keys(raw);

  if (
    type === 'db-maintenance' ||
    type === 'fts-rebuild' ||
    type === 'db-integrity' ||
    type === 'semantic-classify'
  ) {
    if (keys.length > 0) {
      return { ok: false, error: `Tipo "${type}" não aceita parâmetros extras.` };
    }
    return { ok: true, payload: {} };
  }

  if (type === 'drive-sync') {
    const allowed = new Set(['rootFolderId', 'rootFolderName', 'forceFull']);
    for (const k of keys) {
      if (!allowed.has(k)) {
        return { ok: false, error: `Parâmetro não permitido em drive-sync: ${k}` };
      }
    }

    const out: Record<string, unknown> = {};
    if (raw.rootFolderId !== undefined) {
      if (typeof raw.rootFolderId !== 'string' || !DRIVE_ID_RE.test(raw.rootFolderId)) {
        return { ok: false, error: 'rootFolderId inválido.' };
      }
      out.rootFolderId = raw.rootFolderId;
    } else {
      const root = db
        .prepare('SELECT id, name FROM root_folders WHERE user_id = ? LIMIT 1')
        .get(userId) as { id: string; name: string } | undefined;
      if (!root) {
        return { ok: false, error: 'Nenhuma pasta raiz configurada para sincronizar.' };
      }
      out.rootFolderId = root.id;
      out.rootFolderName = root.name;
    }

    if (raw.rootFolderName !== undefined) {
      if (
        typeof raw.rootFolderName !== 'string' ||
        raw.rootFolderName.trim().length === 0 ||
        raw.rootFolderName.length > 255
      ) {
        return { ok: false, error: 'rootFolderName inválido.' };
      }
      out.rootFolderName = raw.rootFolderName.trim();
    }

    if (raw.forceFull !== undefined) {
      if (typeof raw.forceFull !== 'boolean') {
        return { ok: false, error: 'forceFull deve ser booleano.' };
      }
      out.forceFull = raw.forceFull;
    }

    return { ok: true, payload: out };
  }

  if (type === 'thumb-warm') {
    const allowed = new Set(['videoIds', 'width']);
    for (const k of keys) {
      if (!allowed.has(k)) {
        return { ok: false, error: `Parâmetro não permitido em thumb-warm: ${k}` };
      }
    }

    const out: Record<string, unknown> = {};
    if (raw.videoIds !== undefined) {
      if (
        !Array.isArray(raw.videoIds) ||
        raw.videoIds.length > 100 ||
        !raw.videoIds.every(
          (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 128,
        )
      ) {
        return {
          ok: false,
          error: 'videoIds deve ser um array de strings (máx. 100 itens).',
        };
      }
      out.videoIds = raw.videoIds;
    } else {
      const recent = db
        .prepare(
          `SELECT id FROM videos
           WHERE user_id = ? AND COALESCE(media_status, 'valid') = 'valid'
           ORDER BY created_time DESC LIMIT 40`,
        )
        .all(userId) as Array<{ id: string }>;
      out.videoIds = recent.map((r) => r.id);
    }

    if (raw.width !== undefined) {
      if (
        typeof raw.width !== 'number' ||
        !Number.isInteger(raw.width) ||
        raw.width < 160 ||
        raw.width > 1920
      ) {
        return { ok: false, error: 'width deve ser um inteiro entre 160 e 1920.' };
      }
      out.width = raw.width;
    }

    return { ok: true, payload: out };
  }

  return { ok: false, error: `Tipo de serviço inválido: ${type}` };
}

// GET /api/jobs/overview — pool status, telemetry, and active/recent jobs (admin only)
router.get('/overview', requireAdmin, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  res.json(jobOrchestrator.getOverview(userId));
});

// POST /api/jobs/:type/trigger — enqueue any service job with urgent priority
router.post('/:type/trigger', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const type = req.params.type as BackgroundJobType;

  if (!VALID_TYPES.has(type)) {
    return res.status(400).json({ error: `Tipo de serviço inválido: ${type}` });
  }

  if (SYSTEM_JOB_TYPES.has(type) && req.user?.role !== 'admin') {
    return res.status(403).json({
      error: 'Acesso restrito a administradores.',
      code: 'ADMIN_REQUIRED',
    });
  }

  const validation = validateJobTriggerPayload(type, userId, req.body);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  const job = jobOrchestrator.enqueue({
    userId: SYSTEM_JOB_TYPES.has(type) ? null : userId,
    type,
    priority: 100,
    payload: validation.payload,
  });

  res.status(202).json({ ok: true, job });
});

// POST /api/jobs/:id/cancel — cancel active/queued job
router.post('/:id/cancel', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const isAdmin = req.user?.role === 'admin';
  const cancelled = jobOrchestrator.cancelJob(userId, req.params.id, isAdmin);
  res.json({ ok: true, cancelled });
});

// POST /api/jobs/pools/:pool/pause (admin only)
router.post('/pools/:pool/pause', requireAdmin, (req: AuthedRequest, res) => {
  const pool = req.params.pool as WorkerPoolName;
  if (!VALID_POOLS.has(pool)) {
    return res.status(400).json({ error: `Pool inválido: ${pool}` });
  }
  jobOrchestrator.pausePool(pool);
  res.json({ ok: true, pool, paused: true });
});

// POST /api/jobs/pools/:pool/resume (admin only)
router.post('/pools/:pool/resume', requireAdmin, (req: AuthedRequest, res) => {
  const pool = req.params.pool as WorkerPoolName;
  if (!VALID_POOLS.has(pool)) {
    return res.status(400).json({ error: `Pool inválido: ${pool}` });
  }
  jobOrchestrator.resumePool(pool);
  res.json({ ok: true, pool, paused: false });
});

export default router;
