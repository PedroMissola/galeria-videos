import { Router } from 'express';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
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

const VALID_POOLS = new Set<WorkerPoolName>(['io', 'cpu', 'db']);

// GET /api/jobs/overview — pool status, telemetry, and active/recent jobs
router.get('/overview', (req: AuthedRequest, res) => {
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

  let payload: Record<string, unknown> = req.body && typeof req.body === 'object' ? { ...req.body } : {};

  if (type === 'drive-sync' && !payload.rootFolderId) {
    const root = db
      .prepare('SELECT id, name FROM root_folders WHERE user_id = ? LIMIT 1')
      .get(userId) as { id: string; name: string } | undefined;
    if (!root) {
      return res.status(400).json({ error: 'Nenhuma pasta raiz configurada para sincronizar.' });
    }
    payload = { ...payload, rootFolderId: root.id, rootFolderName: root.name };
  }

  const job = jobOrchestrator.enqueue({
    userId:
      type === 'db-maintenance' || type === 'fts-rebuild' || type === 'db-integrity'
        ? null
        : userId,
    type,
    priority: 100,
    payload,
  });

  res.status(202).json({ ok: true, job });
});

// POST /api/jobs/:id/cancel — cancel active/queued job
router.post('/:id/cancel', (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const cancelled = jobOrchestrator.cancelJob(userId, req.params.id);
  res.json({ ok: true, cancelled });
});

// POST /api/jobs/pools/:pool/pause
router.post('/pools/:pool/pause', (req: AuthedRequest, res) => {
  const pool = req.params.pool as WorkerPoolName;
  if (!VALID_POOLS.has(pool)) {
    return res.status(400).json({ error: `Pool inválido: ${pool}` });
  }
  jobOrchestrator.pausePool(pool);
  res.json({ ok: true, pool, paused: true });
});

// POST /api/jobs/pools/:pool/resume
router.post('/pools/:pool/resume', (req: AuthedRequest, res) => {
  const pool = req.params.pool as WorkerPoolName;
  if (!VALID_POOLS.has(pool)) {
    return res.status(400).json({ error: `Pool inválido: ${pool}` });
  }
  jobOrchestrator.resumePool(pool);
  res.json({ ok: true, pool, paused: false });
});

export default router;
