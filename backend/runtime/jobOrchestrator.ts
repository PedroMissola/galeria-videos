import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { bumpCatalogVersion, db } from '../database/db.js';
import {
  getDatabaseHealthSnapshot,
  logDbAuditEvent,
  runIntegrityAudit,
} from '../database/enterpriseSchema.js';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { ML_MODEL_PATH, type PersistedMlModel } from '../ml/catalogStore.js';
import { predictFamilyFromModel } from '../ml/layerA_clustering.js';
import {
  bootstrapFunctionalCategory,
  detectLanguage,
  extractColorsAndModifiers,
  OnlineSGDClassifier,
} from '../ml/layerB_classifier.js';
import { detectNameFormatMismatch, normalizeVideoName } from '../ml/preprocess.js';
import { DATA_DIR } from '../config/paths.js';
import { logger } from '../utils/logger.js';
import { getDriveAuthStatus } from '../services/driveAuth.js';
import { executeDriveSyncJob } from '../services/driveIndexer.js';
import { pruneThumbCache, warmThumbnailsForVideos } from '../services/mediaService.js';
import { cpuPool } from './cpuPool.js';
import { eventBus } from './eventBus.js';
import { resourceGuard, type WorkerPoolName } from './resourceGuard.js';

export type BackgroundJobType =
  | 'drive-sync'
  | 'thumb-warm'
  | 'semantic-classify'
  | 'fts-rebuild'
  | 'db-maintenance'
  | 'db-integrity';

export const CURRENT_CLASSIFIER_VERSION = 3;

const POOL_LIMITS: Record<WorkerPoolName, number> = {
  io: 2,
  cpu: 1,
  db: 1,
};

const TICK_INTERVAL_MS = 15_000;
const AUTO_SYNC_ACTIVE_USER_SEC = 15 * 60;
const AUTO_SYNC_IDLE_USER_SEC = 45 * 60;
const DB_MAINTENANCE_INTERVAL_SEC = 6 * 3600;
const DB_INTEGRITY_INTERVAL_SEC = 24 * 3600;

interface BackgroundJobRow {
  id: string;
  user_id: string | null;
  type: BackgroundJobType;
  pool: WorkerPoolName;
  priority: number;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  payload_json: string | null;
  result_json: string | null;
  progress_json: string | null;
  attempts: number;
  max_attempts: number;
  run_after: number;
  started_at: number | null;
  finished_at: number | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

function getPoolForType(type: BackgroundJobType): WorkerPoolName {
  switch (type) {
    case 'drive-sync':
    case 'thumb-warm':
      return 'io';
    case 'semantic-classify':
    case 'fts-rebuild':
      return 'cpu';
    case 'db-maintenance':
    case 'db-integrity':
      return 'db';
  }
}

class JobOrchestrator {
  private tickTimer: NodeJS.Timeout | null = null;
  private isStarted = false;
  private readonly pausedPools = new Set<WorkerPoolName>();
  private readonly runningCounts: Record<WorkerPoolName, number> = { io: 0, cpu: 0, db: 0 };
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly activePromises = new Set<Promise<void>>();

  start(): void {
    if (this.isStarted) return;
    this.isStarted = true;
    this.recoverInterruptedJobs();

    this.tickTimer = setInterval(() => {
      this.tick();
    }, TICK_INTERVAL_MS);
    this.tickTimer.unref();

    // Run an initial dispatch shortly after boot
    setTimeout(() => this.tick(), 2500).unref();
    logger.info('JobOrchestrator started', { pools: POOL_LIMITS });
  }

  stop(): void {
    this.isStarted = false;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
    this.activeControllers.clear();
    cpuPool.terminate();
  }

  async stopAndWait(timeoutMs = 5000): Promise<void> {
    this.stop();
    if (this.activePromises.size === 0) return;
    await Promise.race([
      Promise.allSettled(Array.from(this.activePromises)),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  pausePool(pool: WorkerPoolName): void {
    this.pausedPools.add(pool);
  }

  resumePool(pool: WorkerPoolName): void {
    this.pausedPools.delete(pool);
    this.dispatchAvailable();
  }

  enqueue(opts: {
    userId: string | null;
    type: BackgroundJobType;
    priority?: number;
    payload?: Record<string, unknown>;
    maxAttempts?: number;
  }): BackgroundJobRow {
    const pool = getPoolForType(opts.type);
    const priority = opts.priority ?? 50;
    const maxAttempts = opts.maxAttempts ?? (opts.type === 'drive-sync' ? 3 : 2);

    // Deduplicate active/queued job of same (user_id, type)
    const existing = opts.userId
      ? (db
          .prepare(
            `SELECT * FROM background_jobs
             WHERE user_id = ? AND type = ? AND status IN ('queued', 'running')
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(opts.userId, opts.type) as BackgroundJobRow | undefined)
      : (db
          .prepare(
            `SELECT * FROM background_jobs
             WHERE user_id IS NULL AND type = ? AND status IN ('queued', 'running')
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(opts.type) as BackgroundJobRow | undefined);

    if (existing) {
      if (existing.status === 'queued' && priority > existing.priority) {
        db.prepare(
          `UPDATE background_jobs
           SET priority = ?, run_after = unixepoch(), payload_json = COALESCE(?, payload_json), updated_at = unixepoch()
           WHERE id = ?`,
        ).run(priority, opts.payload ? JSON.stringify(opts.payload) : null, existing.id);
      }
      setImmediate(() => this.dispatchAvailable());
      return db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(existing.id) as BackgroundJobRow;
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO background_jobs (id, user_id, type, pool, priority, status, payload_json, max_attempts)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
    ).run(
      id,
      opts.userId,
      opts.type,
      pool,
      priority,
      opts.payload ? JSON.stringify(opts.payload) : null,
      maxAttempts,
    );

    const created = db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(id) as BackgroundJobRow;
    if (opts.userId) {
      eventBus.emitToUser(opts.userId, 'job:status', {
        jobId: created.id,
        type: created.type,
        status: created.status,
      });
    }

    setImmediate(() => this.dispatchAvailable());
    return created;
  }

  cancelJob(userId: string, jobId: string, isAdmin = false): boolean {
    const row = isAdmin
      ? (db
          .prepare('SELECT * FROM background_jobs WHERE id = ? AND (user_id = ? OR user_id IS NULL) LIMIT 1')
          .get(jobId, userId) as BackgroundJobRow | undefined)
      : (db
          .prepare('SELECT * FROM background_jobs WHERE id = ? AND user_id = ? LIMIT 1')
          .get(jobId, userId) as BackgroundJobRow | undefined);

    if (!row || !['queued', 'running'].includes(row.status)) {
      return false;
    }

    const ctrl = this.activeControllers.get(jobId);
    if (ctrl) ctrl.abort();

    db.prepare(
      `UPDATE background_jobs
       SET status = 'cancelled', finished_at = unixepoch(), error_message = 'Cancelado pelo usuário', updated_at = unixepoch()
       WHERE id = ? AND status IN ('queued', 'running')`,
    ).run(jobId);

    if (row.user_id) {
      eventBus.emitToUser(row.user_id, 'job:status', {
        jobId,
        type: row.type,
        status: 'cancelled',
      });
    }
    return true;
  }

  recoverInterruptedJobs(): void {
    const info = db
      .prepare(
        `UPDATE background_jobs
         SET status = 'queued',
             attempts = CASE WHEN attempts > 0 THEN attempts - 1 ELSE 0 END,
             run_after = unixepoch(),
             updated_at = unixepoch()
         WHERE status = 'running'`,
      )
      .run();

    if (info.changes > 0) {
      logger.info('Recovered interrupted background jobs', { count: info.changes });
    }
  }

  getOverview(userId: string) {
    const activeJobs = db
      .prepare(
        `SELECT * FROM background_jobs
         WHERE (user_id = ? OR user_id IS NULL) AND status IN ('queued', 'running')
         ORDER BY priority DESC, created_at ASC`,
      )
      .all(userId) as BackgroundJobRow[];

    const recentJobs = db
      .prepare(
        `SELECT * FROM background_jobs
         WHERE (user_id = ? OR user_id IS NULL) AND status IN ('completed', 'failed', 'cancelled')
         ORDER BY COALESCE(finished_at, updated_at) DESC
         LIMIT 15`,
      )
      .all(userId) as BackgroundJobRow[];

    const catalogMeta = db
      .prepare('SELECT * FROM catalog_meta WHERE user_id = ? LIMIT 1')
      .get(userId) as any;

    return {
      pools: {
        io: {
          limit: POOL_LIMITS.io,
          running: this.runningCounts.io,
          paused: this.pausedPools.has('io'),
        },
        cpu: {
          limit: POOL_LIMITS.cpu,
          running: this.runningCounts.cpu,
          paused: this.pausedPools.has('cpu'),
          workerThreadActive: cpuPool.isActive(),
        },
        db: {
          limit: POOL_LIMITS.db,
          running: this.runningCounts.db,
          paused: this.pausedPools.has('db'),
        },
      },
      telemetry: resourceGuard.getTelemetry(),
      sse: eventBus.getStats(),
      database: getDatabaseHealthSnapshot(
        db,
        ioCoordinator.getMetrics(),
        resourceGuard.getWalSizeMB(),
      ),
      catalogMeta: catalogMeta ?? null,
      activeJobs,
      recentJobs,
    };
  }

  /**
   * Opportunity sensor loop: evaluates whether background maintenance,
   * incremental Drive sync, or semantic classification should run now.
   */
  tick(): void {
    if (!this.isStarted) return;

    this.evaluateDbMaintenanceOpportunity();
    this.evaluateDbIntegrityOpportunity();
    this.evaluateAutoDriveSyncOpportunity();
    this.evaluateSemanticClassifyOpportunity();
    this.dispatchAvailable();
  }

  private evaluateDbIntegrityOpportunity() {
    if (this.pausedPools.has('db')) return;
    if (!resourceGuard.canDispatch('db', 'low').allowed) return;

    const lastIntegrity = db
      .prepare(
        `SELECT MAX(created_at) AS t FROM db_audit_log WHERE event_type = 'integrity_check'`,
      )
      .get() as { t: number | null } | undefined;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!lastIntegrity?.t || nowSec - lastIntegrity.t >= DB_INTEGRITY_INTERVAL_SEC) {
      this.enqueue({
        userId: null,
        type: 'db-integrity',
        priority: 5,
      });
    }
  }

  private evaluateDbMaintenanceOpportunity() {
    if (this.pausedPools.has('db')) return;
    if (!resourceGuard.canDispatch('db', 'low').allowed) return;

    const walMB = resourceGuard.getWalSizeMB();
    const lastMaintRow = db
      .prepare(
        `SELECT MAX(t) AS t FROM (
           SELECT MAX(created_at) AS t FROM db_audit_log WHERE event_type = 'maintenance'
           UNION ALL
           SELECT MAX(last_maintenance_at) AS t FROM catalog_meta
         )`,
      )
      .get() as { t: number | null } | undefined;
    const lastMaint = lastMaintRow?.t ?? null;
    const nowSec = Math.floor(Date.now() / 1000);
    const stale = !lastMaint || nowSec - lastMaint >= DB_MAINTENANCE_INTERVAL_SEC;

    if (walMB >= 2.0 || stale) {
      this.enqueue({
        userId: null,
        type: 'db-maintenance',
        priority: 10,
      });
    }
  }

  private evaluateAutoDriveSyncOpportunity() {
    if (this.pausedPools.has('io')) return;
    if (!resourceGuard.canDispatch('io', 'normal').allowed) return;

    const roots = db
      .prepare(
        `SELECT rf.user_id, rf.id AS root_folder_id, rf.name AS root_folder_name,
                dss.last_full_sync_at, dss.last_incremental_sync_at, dss.start_page_token
         FROM root_folders rf
         LEFT JOIN drive_sync_state dss ON dss.user_id = rf.user_id`,
      )
      .all() as Array<{
      user_id: string;
      root_folder_id: string;
      root_folder_name: string;
      last_full_sync_at: number | null;
      last_incremental_sync_at: number | null;
      start_page_token: string | null;
    }>;

    const nowSec = Math.floor(Date.now() / 1000);

    for (const r of roots) {
      const driveStatus = getDriveAuthStatus(r.user_id);
      if (!driveStatus.connected) continue;

      const lastSync = Math.max(r.last_full_sync_at ?? 0, r.last_incremental_sync_at ?? 0);
      const userRecentMs = Date.now() - resourceGuard.getUserLastActivity(r.user_id);
      const thresholdSec = userRecentMs < 3600_000 ? AUTO_SYNC_ACTIVE_USER_SEC : AUTO_SYNC_IDLE_USER_SEC;

      if (nowSec - lastSync >= thresholdSec) {
        this.enqueue({
          userId: r.user_id,
          type: 'drive-sync',
          priority: 45,
          payload: {
            rootFolderId: r.root_folder_id,
            rootFolderName: r.root_folder_name,
            forceFull: !r.start_page_token,
          },
        });
      }
    }
  }

  private evaluateSemanticClassifyOpportunity() {
    if (this.pausedPools.has('cpu')) return;
    if (!resourceGuard.canDispatch('cpu', 'low').allowed) return;

    const candidates = db
      .prepare(
        `SELECT DISTINCT v.user_id
         FROM videos v
         LEFT JOIN catalog_meta cm ON cm.user_id = v.user_id
         WHERE COALESCE(cm.dirty_classify_count, 0) > 0
            OR COALESCE(cm.classifier_version, 0) < ?`,
      )
      .all(CURRENT_CLASSIFIER_VERSION) as Array<{ user_id: string }>;

    for (const c of candidates) {
      this.enqueue({
        userId: c.user_id,
        type: 'semantic-classify',
        priority: 20,
      });
    }
  }

  private dispatchAvailable() {
    if (!this.isStarted) return;

    const pools: WorkerPoolName[] = ['io', 'cpu', 'db'];
    for (const pool of pools) {
      if (this.pausedPools.has(pool)) continue;

      while (this.runningCounts[pool] < POOL_LIMITS[pool]) {
        const nextJob = db
          .prepare(
            `SELECT * FROM background_jobs
             WHERE pool = ? AND status = 'queued' AND run_after <= unixepoch()
             ORDER BY priority DESC, created_at ASC
             LIMIT 1`,
          )
          .get(pool) as BackgroundJobRow | undefined;

        if (!nextJob) break;

        const guard = resourceGuard.canDispatch(pool, nextJob.priority);
        if (!guard.allowed) {
          break;
        }

        this.startJobExecution(nextJob);
      }
    }
  }

  private startJobExecution(job: BackgroundJobRow) {
    this.runningCounts[job.pool] += 1;
    const controller = new AbortController();
    this.activeControllers.set(job.id, controller);

    db.prepare(
      `UPDATE background_jobs
       SET status = 'running', attempts = attempts + 1, started_at = unixepoch(), error_message = NULL, updated_at = unixepoch()
       WHERE id = ?`,
    ).run(job.id);

    if (job.user_id) {
      eventBus.emitToUser(job.user_id, 'job:status', {
        jobId: job.id,
        type: job.type,
        status: 'running',
      });
    }

    const runPromise = (async () => {
      try {
        const result = await this.executeJob(job, controller.signal);
        const updInfo = db
          .prepare(
            `UPDATE background_jobs
             SET status = 'completed', result_json = ?, finished_at = unixepoch(), updated_at = unixepoch()
             WHERE id = ? AND status = 'running'`,
          )
          .run(result ? JSON.stringify(result) : null, job.id);

        if (job.user_id && updInfo.changes > 0) {
          eventBus.emitToUser(job.user_id, 'job:status', {
            jobId: job.id,
            type: job.type,
            status: 'completed',
            result,
          });
        }
      } catch (err: any) {
        const isCancelled = controller.signal.aborted || err?.message === 'AbortError';
        if (isCancelled) {
          db.prepare(
            `UPDATE background_jobs
             SET status = 'cancelled', finished_at = unixepoch(), error_message = 'Cancelado', updated_at = unixepoch()
             WHERE id = ? AND status = 'running'`,
          ).run(job.id);
        } else {
          const fresh = db
            .prepare('SELECT attempts, max_attempts FROM background_jobs WHERE id = ?')
            .get(job.id) as { attempts: number; max_attempts: number } | undefined;

          const attempts = fresh?.attempts ?? job.attempts + 1;
          const maxAttempts = fresh?.max_attempts ?? job.max_attempts;

          if (attempts < maxAttempts) {
            const backoffSec = Math.pow(2, attempts) * 15;
            db.prepare(
              `UPDATE background_jobs
               SET status = 'queued', run_after = unixepoch() + ?, error_message = ?, updated_at = unixepoch()
               WHERE id = ? AND status = 'running'`,
            ).run(backoffSec, err?.message || 'Erro transitório', job.id);
          } else {
            db.prepare(
              `UPDATE background_jobs
               SET status = 'failed', finished_at = unixepoch(), error_message = ?, updated_at = unixepoch()
               WHERE id = ? AND status = 'running'`,
            ).run(err?.message || 'Falha definitiva no job', job.id);

            if (job.user_id) {
              eventBus.emitToUser(job.user_id, 'job:status', {
                jobId: job.id,
                type: job.type,
                status: 'failed',
                error: err?.message,
              });
            }
          }
        }
      } finally {
        this.activeControllers.delete(job.id);
        this.runningCounts[job.pool] = Math.max(0, this.runningCounts[job.pool] - 1);
        setImmediate(() => this.dispatchAvailable());
      }
    })();

    this.activePromises.add(runPromise);
    runPromise.finally(() => {
      this.activePromises.delete(runPromise);
    });
  }

  private async executeJob(job: BackgroundJobRow, signal: AbortSignal): Promise<Record<string, unknown> | null> {
    const payload = job.payload_json ? JSON.parse(job.payload_json) : {};

    switch (job.type) {
      case 'drive-sync': {
        if (!job.user_id) throw new Error('drive-sync requires user_id');
        const rootFolderId = String(payload.rootFolderId || '');
        const rootFolderName = String(payload.rootFolderName || 'FUNDOS');
        const forceFull = Boolean(payload.forceFull);
        const scanJobId = payload.scanJobId ? String(payload.scanJobId) : undefined;

        const summary = await executeDriveSyncJob({
          scanJobId,
          userId: job.user_id,
          rootFolderId,
          rootFolderName,
          forceFull,
          signal,
        });

        // Opportunistically warm thumbnails for newly upserted videos
        if (summary.upsertedIds.length > 0) {
          this.enqueue({
            userId: job.user_id,
            type: 'thumb-warm',
            priority: 15,
            payload: { videoIds: summary.upsertedIds.slice(0, 40), width: 640 },
          });
        }

        return {
          mode: summary.mode,
          upserted: summary.videosUpserted,
          deleted: summary.videosDeleted,
        };
      }

      case 'thumb-warm': {
        if (!job.user_id) return { warmed: 0, skipped: 0 };
        const videoIds: string[] = Array.isArray(payload.videoIds) ? payload.videoIds : [];
        const width = Number(payload.width || 640);
        return await warmThumbnailsForVideos(job.user_id, videoIds, width, signal);
      }

      case 'semantic-classify': {
        if (!job.user_id) return { processed: 0 };
        const rows = db
          .prepare('SELECT id, name, width, height FROM videos WHERE user_id = ?')
          .all(job.user_id) as Array<{ id: string; name: string; width: number; height: number }>;

        if (rows.length === 0) {
          bumpCatalogVersion(job.user_id, {
            resetDirty: true,
            classifierVersion: CURRENT_CLASSIFIER_VERSION,
          });
          return { processed: 0 };
        }

        const CHUNK = 500;
        let processed = 0;

        const SQL_UP_VIDEO = `UPDATE videos SET
             format_key = ?, formato_resolucao = ?, aspect_ratio_key = ?, resolution_key = ?,
             resolution_label = ?, aspect_ratio_label = ?,
             is_ultrawide = ?, is_4k = ?, is_1440p = ?, is_1080p = ?, is_720p = ?,
             is_vertical = ?, is_square = ?, is_4_3 = ?,
             nome_principal = ?, tags_extraidas = ?, categoria_agrupamento = ?, extensao = ?,
             clean_name = ?, theme_stem = ?, ml_family = ?, ml_subfamily = ?,
             functional_category = ?, colors_json = ?, modifiers_json = ?, language = ?,
             media_status = ?, name_format_mismatch = ?
           WHERE user_id = ? AND id = ?`;

        const SQL_UP_META = `INSERT INTO video_pipeline_metadata (
             user_id, video_id, nome_arquivo, nome_principal, formato_resolucao,
             tags_extraidas, tags_classificadas, categoria_agrupamento, extensao,
             prefixo, sufixo, is_regex_valid, processed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
           ON CONFLICT(user_id, video_id) DO UPDATE SET
             nome_arquivo          = excluded.nome_arquivo,
             nome_principal        = excluded.nome_principal,
             formato_resolucao     = excluded.formato_resolucao,
             tags_extraidas        = excluded.tags_extraidas,
             tags_classificadas    = excluded.tags_classificadas,
             categoria_agrupamento = excluded.categoria_agrupamento,
             extensao              = excluded.extensao,
             prefixo               = excluded.prefixo,
             sufixo                = excluded.sufixo,
             is_regex_valid        = excluded.is_regex_valid,
             processed_at          = unixepoch()`;

        let mlModel: PersistedMlModel | null = null;
        let sgdClf: OnlineSGDClassifier | null = null;
        try {
          if (fs.existsSync(ML_MODEL_PATH)) {
            const rawModel = await fsp.readFile(ML_MODEL_PATH, 'utf8');
            mlModel = JSON.parse(rawModel) as PersistedMlModel;
            sgdClf = OnlineSGDClassifier.fromJSON(mlModel.layerB_sgd);
          }
        } catch {}

        for (let i = 0; i < rows.length; i += CHUNK) {
          if (signal.aborted) throw new Error('AbortError');
          const slice = rows.slice(i, i + CHUNK);
          const classified = await cpuPool.classifyBatch(slice);

          // Pre-compute ML inference outside SQLite write transaction
          const preparedBatch = classified.map((item) => {
            const { clean_name, theme_stem } = normalizeVideoName(item.meta.nomeArquivo);
            const fam = mlModel
              ? predictFamilyFromModel(theme_stem, mlModel.layerA)
              : { family: item.meta.categoriaAgrupamento, subfamily: 'Principal' };
            const funcCat = sgdClf
              ? sgdClf.predict(`${clean_name} ${theme_stem}`).label
              : bootstrapFunctionalCategory(item.meta.nomeArquivo, clean_name);
            const { colors, modifiers } = extractColorsAndModifiers(clean_name);
            const lang = detectLanguage(item.meta.nomeArquivo, clean_name);
            const isCorrupted =
              item.specs.isCorrupted || item.specs.width <= 0 || item.specs.height <= 0;
            const realFormatLabel =
              item.specs.formatKey === 'TRIPLE_ULTRAWIDE'
                ? 'Triple Ultrawide'
                : item.specs.formatKey === 'SUPER_ULTRAWIDE'
                  ? 'Super Ultrawide'
                  : item.specs.formatKey === 'ULTRAWIDE'
                    ? 'Ultrawide'
                    : 'Normal 16:9';
            const mismatch = isCorrupted
              ? { diverged: false }
              : detectNameFormatMismatch(
                  item.meta.nomeArquivo,
                  realFormatLabel,
                  item.specs.resolutionKey === '4K' ? '4K' : '1080p',
                  item.specs.width,
                  item.specs.height,
                );

            const enrichedTags = Array.from(
              new Set([
                ...item.meta.tagsExtraidas,
                ...colors,
                ...modifiers,
                fam.family,
                ...(fam.subfamily !== 'Principal' ? [fam.subfamily] : []),
              ]),
            );

            return {
              item,
              clean_name,
              theme_stem,
              fam,
              funcCat,
              colorsJson: JSON.stringify(colors),
              modifiersJson: JSON.stringify(modifiers),
              lang,
              isCorrupted,
              mismatchDiverged: mismatch.diverged,
              tagsJson: JSON.stringify(enrichedTags),
              classifiedTagsJson: JSON.stringify(item.meta.tagsClassificadas),
            };
          });

          await ioCoordinator.writeInChunks(
            'semantic-classify',
            preparedBatch,
            100,
            (writeSlice, _writer, stmt) => {
              const updVideo = stmt(SQL_UP_VIDEO);
              const updMeta = stmt(SQL_UP_META);
              for (const row of writeSlice) {
                const { item, clean_name, theme_stem, fam, funcCat, colorsJson, modifiersJson, lang, isCorrupted, mismatchDiverged, tagsJson, classifiedTagsJson } = row;
                updVideo.run(
                  item.specs.formatKey,
                  item.specs.formatKey,
                  item.specs.aspectRatioKey,
                  item.specs.resolutionKey,
                  item.specs.resolutionLabel,
                  item.specs.aspectRatioLabel,
                  item.specs.isUltrawide ? 1 : 0,
                  item.specs.is4K ? 1 : 0,
                  item.specs.is1440p ? 1 : 0,
                  item.specs.is1080p ? 1 : 0,
                  item.specs.is720p ? 1 : 0,
                  item.specs.isVertical ? 1 : 0,
                  item.specs.isSquare ? 1 : 0,
                  item.specs.is4_3 ? 1 : 0,
                  fam.family || item.meta.nomePrincipal,
                  tagsJson,
                  funcCat,
                  item.meta.extensao,
                  clean_name,
                  theme_stem,
                  fam.family,
                  fam.subfamily,
                  funcCat,
                  colorsJson,
                  modifiersJson,
                  lang,
                  isCorrupted ? 'corrupted' : 'valid',
                  mismatchDiverged ? 1 : 0,
                  job.user_id,
                  item.id,
                );
                updMeta.run(
                  job.user_id,
                  item.id,
                  item.meta.nomeArquivo,
                  fam.family || item.meta.nomePrincipal,
                  item.specs.formatKey,
                  tagsJson,
                  classifiedTagsJson,
                  funcCat,
                  item.meta.extensao,
                  item.meta.prefixo,
                  item.meta.sufixo,
                  item.meta.isRegexValid ? 1 : 0,
                );
              }
            },
            { priority: 'low', signal },
          );

          processed += classified.length;
        }

        const version = await ioCoordinator.enqueueWrite(
          'semantic-classify:bump-version',
          () =>
            bumpCatalogVersion(job.user_id!, {
              resetDirty: true,
              classifierVersion: CURRENT_CLASSIFIER_VERSION,
            }),
          { priority: 'low' },
        );
        eventBus.emitToUser(job.user_id, 'catalog:delta', {
          version,
          source: 'semantic-classify',
          processed,
        });

        return { processed, version };
      }

      case 'fts-rebuild': {
        await ioCoordinator.enqueueWrite(
          'job:fts-rebuild',
          (writer) => {
            writer.exec("INSERT INTO videos_fts(videos_fts) VALUES('rebuild');");
          },
          { priority: 'normal' },
        );
        return { rebuilt: true };
      }

      case 'db-integrity': {
        const report = await ioCoordinator.enqueueWrite(
          'job:db-integrity',
          (writer) => runIntegrityAudit(writer),
          { priority: 'low' },
        );

        if (report.ftsDrift) {
          logger.warn('FTS5 drift detected during integrity audit; enqueuing auto-rebuild');
          this.enqueue({
            userId: null,
            type: 'fts-rebuild',
            priority: 60,
          });
        }

        return { ...report };
      }

      case 'db-maintenance': {
        const maintStart = performance.now();
        const telemetry = resourceGuard.getTelemetry();
        const mode =
          telemetry.activeMediaStreams > 0
            ? 'PASSIVE'
            : telemetry.walSizeMB >= 12
              ? 'RESTART'
              : 'TRUNCATE';

        const maintTxResult = await ioCoordinator.enqueueWrite(
          'job:db-maintenance',
          (writer) => {
            writer.pragma('optimize');

            const lastAnalyze = writer
              .prepare(
                `SELECT MAX(created_at) AS t FROM db_audit_log WHERE event_type = 'maintenance'`,
              )
              .get() as { t: number | null } | undefined;
            const nowSec = Math.floor(Date.now() / 1000);
            let analyzed = false;
            if (!lastAnalyze?.t || nowSec - lastAnalyze.t >= 20 * 3600) {
              writer.exec('ANALYZE;');
              analyzed = true;
            }

            const purgedJobs = writer
              .prepare(
                `DELETE FROM background_jobs
                 WHERE status IN ('completed', 'failed', 'cancelled')
                   AND COALESCE(finished_at, updated_at) < unixepoch() - 604800`,
              )
              .run().changes;

            const purgedRuns = writer
              .prepare(
                `DELETE FROM pipeline_scheduler_runs
                 WHERE started_at < unixepoch() - 2592000`,
              )
              .run().changes;

            writer
              .prepare(
                `DELETE FROM db_audit_log
                 WHERE id NOT IN (SELECT id FROM db_audit_log ORDER BY id DESC LIMIT 500)`,
              )
              .run();

            writer
              .prepare(
                `UPDATE catalog_meta SET last_maintenance_at = unixepoch(), updated_at = unixepoch()`,
              )
              .run();

            return { analyzed, purgedJobs, purgedRuns };
          },
          { priority: 'low' },
        );

        await ioCoordinator.drain(2000);

        let freelistCount = 0;
        let vacuumed = false;
        if (!db.inTransaction) {
          freelistCount = Number(db.pragma('freelist_count', { simple: true }) || 0);
          if (freelistCount > 32 && !db.inTransaction) {
            db.pragma('incremental_vacuum(128)');
            vacuumed = true;
          }
          if (!db.inTransaction) {
            db.pragma(`wal_checkpoint(${mode})`);
          }
        }

        const maintResult = {
          freelistCount,
          vacuumed,
          ...maintTxResult,
        };

        const prunedThumbs = await pruneThumbCache();

        // Daily rotating SQLite backup (keep last 3 snapshots)
        let backupCreated: string | null = null;
        try {
          const backupsDir = path.join(DATA_DIR, 'backups');
          if (!fs.existsSync(backupsDir)) {
            fs.mkdirSync(backupsDir, { recursive: true });
          }
          const today = new Date().toISOString().slice(0, 10);
          const backupPath = path.join(backupsDir, `gallery-${today}.db`);
          if (!fs.existsSync(backupPath)) {
            const bkStart = performance.now();
            const tmpBackupPath = `${backupPath}.${process.pid}.tmp`;
            try {
              await db.backup(tmpBackupPath);
              await fsp.rename(tmpBackupPath, backupPath);
            } catch (bkWriteErr) {
              await fsp.unlink(tmpBackupPath).catch(() => {});
              throw bkWriteErr;
            }
            backupCreated = `gallery-${today}.db`;

            const files = (await fsp.readdir(backupsDir))
              .filter((f) => f.startsWith('gallery-') && f.endsWith('.db'))
              .sort()
              .reverse();
            for (const old of files.slice(3)) {
              await fsp.unlink(path.join(backupsDir, old)).catch(() => {});
            }

            logDbAuditEvent(
              db,
              'backup',
              'info',
              performance.now() - bkStart,
              { file: backupCreated },
            );
          }
        } catch (bkErr) {
          logger.warn('SQLite daily backup skipped/failed', { error: (bkErr as Error).message });
        }

        const totalMs = Math.round(performance.now() - maintStart);
        const walAfterMB = resourceGuard.getWalSizeMB();

        logDbAuditEvent(db, 'maintenance', 'info', totalMs, {
          checkpointMode: mode,
          ...maintResult,
          prunedThumbs,
          backupCreated,
          walAfterMB,
        });

        logger.info('DB maintenance completed', {
          checkpointMode: mode,
          ...maintResult,
          prunedThumbs,
          backupCreated,
          walSizeMB: walAfterMB,
        });

        return {
          checkpointMode: mode,
          ...maintResult,
          prunedThumbs,
          backupCreated,
          walAfterMB,
        };
      }
    }
  }
}

export const jobOrchestrator = new JobOrchestrator();
