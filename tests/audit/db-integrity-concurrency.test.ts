import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate DATA_DIR BEFORE importing any backend modules
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galeria-db-test-'));
process.env.DATA_DIR = tmpDataDir;
process.env.NODE_ENV = 'development';

const { db, getReadDb, closeDatabases, migrate, getCatalogVersion, bumpCatalogVersion } = await import(
  '../../backend/database/db.js'
);
const { applyEnterpriseSchema, reconcileCatalogCounters, runIntegrityAudit } = await import(
  '../../backend/database/enterpriseSchema.js'
);
const { auth, initAuthMigrations } = await import('../../backend/auth/auth.js');
const { ioCoordinator } = await import('../../backend/database/ioCoordinator.js');
const { resourceGuard } = await import('../../backend/runtime/resourceGuard.js');
const { eventBus } = await import('../../backend/runtime/eventBus.js');
const { jobOrchestrator } = await import('../../backend/runtime/jobOrchestrator.js');

const USER_1 = 'db-audit-user-1';
const FOLDER_A = 'folder-a';
const FOLDER_B = 'folder-b';

function createMockSsePair() {
  const req = new EventEmitter() as any;
  const chunks: string[] = [];
  let ended = false;
  const res = {
    write(data: string) {
      if (ended) throw new Error('stream ended');
      chunks.push(data);
      return true;
    },
    end() {
      ended = true;
    },
    isEnded: () => ended,
    getChunks: () => chunks,
  } as any;
  return { req, res };
}

before(async () => {
  migrate();
  applyEnterpriseSchema(db);
  await initAuthMigrations();

  db.prepare(`INSERT INTO users (sub, email, display_name) VALUES (?, 'u1@test.local', 'User 1')`).run(USER_1);
  db.prepare(`INSERT INTO subfolders (user_id, id, name, path, video_count) VALUES (?, ?, 'Folder A', 'FUNDOS/Folder A', 0)`).run(
    USER_1,
    FOLDER_A,
  );
  db.prepare(`INSERT INTO subfolders (user_id, id, name, path, video_count) VALUES (?, ?, 'Folder B', 'FUNDOS/Folder B', 0)`).run(
    USER_1,
    FOLDER_B,
  );
});

after(async () => {
  jobOrchestrator.stop();
  eventBus.stop();
  await ioCoordinator.drain(3000);
  closeDatabases();
  try {
    fs.rmSync(tmpDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
});

describe('Database Integrity, Triggers, IoCoordinator & Runtime Audit Suite', () => {
  describe('1. Enterprise Schema, Triggers, FTS5, Audit & Versioning', () => {
    it('fires videos_stats_ai/au/ad, subfolders video_count, dup_sig, and FTS5 sync triggers', () => {
      db.prepare(
        `INSERT INTO videos (
           user_id, id, name, mime_type, size_bytes, duration_seconds, folder_id,
           is_4k, is_1080p, format_key, formato_resolucao
         ) VALUES (?, 'v1', 'Worship 4K.mp4', 'video/mp4', 1000, 30.2, ?, 1, 0, '4K', '4K')`,
      ).run(USER_1, FOLDER_A);

      let stats = db.prepare('SELECT * FROM user_catalog_stats WHERE user_id = ?').get(USER_1) as any;
      assert.equal(stats.total_videos, 1);
      assert.equal(stats.total_bytes, 1000);
      assert.equal(stats.total_seconds, 30.2);
      assert.equal(stats.count_4k, 1);

      let folderA = db.prepare('SELECT video_count FROM subfolders WHERE user_id = ? AND id = ?').get(USER_1, FOLDER_A) as any;
      assert.equal(folderA.video_count, 1);

      // FTS5 insert sync
      let ftsMatch = db.prepare(`SELECT rowid FROM videos_fts WHERE videos_fts MATCH '"worship"*'`).all();
      assert.equal(ftsMatch.length, 1);

      // Update name, folder_id, size_bytes, is_4k -> is_1080p
      db.prepare(
        `UPDATE videos SET
           name = 'Neon 1080p.mp4', size_bytes = 2500, folder_id = ?, is_4k = 0, is_1080p = 1
         WHERE user_id = ? AND id = 'v1'`,
      ).run(FOLDER_B, USER_1);

      stats = db.prepare('SELECT * FROM user_catalog_stats WHERE user_id = ?').get(USER_1) as any;
      assert.equal(stats.total_bytes, 2500);
      assert.equal(stats.count_4k, 0);
      assert.equal(stats.count_1080p, 1);

      folderA = db.prepare('SELECT video_count FROM subfolders WHERE user_id = ? AND id = ?').get(USER_1, FOLDER_A) as any;
      const folderB = db.prepare('SELECT video_count FROM subfolders WHERE user_id = ? AND id = ?').get(USER_1, FOLDER_B) as any;
      assert.equal(folderA.video_count, 0);
      assert.equal(folderB.video_count, 1);

      // FTS5 update sync
      assert.equal(db.prepare(`SELECT rowid FROM videos_fts WHERE videos_fts MATCH '"worship"*'`).all().length, 0);
      assert.equal(db.prepare(`SELECT rowid FROM videos_fts WHERE videos_fts MATCH '"neon"*'`).all().length, 1);

      // Favorites triggers + cascade cleanup trigger
      db.prepare('INSERT INTO favorites (user_id, video_id) VALUES (?, ?)').run(USER_1, 'v1');
      db.prepare('INSERT INTO ndi_playlist (user_id, position, video_id) VALUES (?, 0, ?)').run(USER_1, 'v1');
      db.prepare(
        `INSERT INTO video_pipeline_metadata (
           user_id, video_id, nome_arquivo, nome_principal, formato_resolucao,
           tags_extraidas, tags_classificadas, categoria_agrupamento, extensao
         ) VALUES (?, 'v1', 'Neon.mp4', 'Neon', '1080P', '[]', '{}', 'Neon', 'mp4')`,
      ).run(USER_1);

      stats = db.prepare('SELECT favorites_count FROM user_catalog_stats WHERE user_id = ?').get(USER_1) as any;
      assert.equal(stats.favorites_count, 1);

      // Delete video -> triggers videos_stats_ad, videos_cascade_cleanup_ad, videos_ad (FTS5)
      db.prepare(`DELETE FROM videos WHERE user_id = ? AND id = 'v1'`).run(USER_1);

      stats = db.prepare('SELECT * FROM user_catalog_stats WHERE user_id = ?').get(USER_1) as any;
      assert.equal(stats.total_videos, 0);
      assert.equal(stats.total_bytes, 0);
      assert.equal(stats.favorites_count, 0);
      assert.equal(
        (db.prepare('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?').get(USER_1) as any).c,
        0,
      );
      assert.equal(
        (db.prepare('SELECT COUNT(*) AS c FROM ndi_playlist WHERE user_id = ?').get(USER_1) as any).c,
        0,
      );
      assert.equal(
        (db.prepare('SELECT COUNT(*) AS c FROM video_pipeline_metadata WHERE user_id = ?').get(USER_1) as any).c,
        0,
      );
      assert.equal(db.prepare(`SELECT rowid FROM videos_fts WHERE videos_fts MATCH '"neon"*'`).all().length, 0);
    });

    it('checks SQLite dup_signature trigger parity with computeDupSignatureJs', () => {
      db.prepare(
        `INSERT INTO videos (user_id, id, name, mime_type, size_bytes, duration_seconds)
         VALUES (?, 'v-dupsig', 'Worship 4K.mp4', 'video/mp4', 100, 30.2)`,
      ).run(USER_1);
      try {
        const row = db.prepare(`SELECT dup_signature FROM videos WHERE user_id = ? AND id = 'v-dupsig'`).get(USER_1) as any;
        assert.equal(row.dup_signature, 'worship.mp4|30');
      } finally {
        db.prepare(`DELETE FROM videos WHERE user_id = ? AND id = 'v-dupsig'`).run(USER_1);
      }
    });

    it('reconcileCatalogCounters and runIntegrityAudit repair drift and clean orphans', () => {
      db.prepare(
        `INSERT INTO videos (user_id, id, name, mime_type, size_bytes, folder_id, is_1080p)
         VALUES (?, 'v2', 'Loop.mp4', 'video/mp4', 500, ?, 1)`,
      ).run(USER_1, FOLDER_A);

      // Artificially corrupt counters and insert orphan favorite
      db.prepare('UPDATE user_catalog_stats SET total_videos = 999 WHERE user_id = ?').run(USER_1);
      db.prepare('UPDATE subfolders SET video_count = 42 WHERE user_id = ? AND id = ?').run(USER_1, FOLDER_A);
      db.prepare(`INSERT INTO favorites (user_id, video_id) VALUES (?, 'non-existent-video')`).run(USER_1);

      const rec = reconcileCatalogCounters(db);
      assert.ok(rec.usersReconciled >= 1);
      assert.equal(rec.subfoldersAdjusted, 1);

      const statsAfter = db.prepare('SELECT total_videos FROM user_catalog_stats WHERE user_id = ?').get(USER_1) as any;
      assert.equal(statsAfter.total_videos, 1);

      // Re-corrupt to test runIntegrityAudit detection + orphan cleanup
      db.prepare('UPDATE user_catalog_stats SET total_videos = 777 WHERE user_id = ?').run(USER_1);
      const report = runIntegrityAudit(db);
      assert.equal(report.ok, true);
      assert.equal(report.quickCheck.toLowerCase(), 'ok');
      assert.equal(report.foreignKeyErrors, 0);
      assert.equal(report.ftsDrift, false);
      assert.equal(report.countersDrifted, true);
      assert.equal(report.orphansCleaned, 1);

      db.prepare(`DELETE FROM videos WHERE user_id = ? AND id = 'v2'`).run(USER_1);
    });

    it('bumpCatalogVersion increments version and tracks dirty_classify_count', () => {
      assert.equal(getCatalogVersion(USER_1), 1);
      const v2 = bumpCatalogVersion(USER_1, { markDirtyCount: 5 });
      assert.equal(v2, 2);
      const v3 = bumpCatalogVersion(USER_1, { markDirtyCount: 3 });
      assert.equal(v3, 3);
      let meta = db.prepare('SELECT dirty_classify_count, classifier_version FROM catalog_meta WHERE user_id = ?').get(USER_1) as any;
      assert.equal(meta.dirty_classify_count, 8);

      const v4 = bumpCatalogVersion(USER_1, { resetDirty: true, classifierVersion: 3 });
      assert.equal(v4, 4);
      meta = db.prepare('SELECT dirty_classify_count, classifier_version FROM catalog_meta WHERE user_id = ?').get(USER_1) as any;
      assert.equal(meta.dirty_classify_count, 0);
      assert.equal(meta.classifier_version, 3);
    });
  });

  describe('2. ioCoordinator — Read/Write Lanes, Priorities, Chunks & Concurrency', () => {
    it('executes dbRead on readonly connection and orders enqueueWrite by priority', async () => {
      const readDb = getReadDb();
      assert.equal(readDb.readonly, true);

      const order: string[] = [];
      // Enqueue multiple items synchronously before queue drains; urgent should jump ahead of low/normal
      const p1 = ioCoordinator.enqueueWrite('first-low', () => order.push('first-low'), { priority: 'low' });
      const p2 = ioCoordinator.enqueueWrite('second-low', () => order.push('second-low'), { priority: 'low' });
      const p3 = ioCoordinator.enqueueWrite('third-urgent', () => order.push('third-urgent'), { priority: 'urgent' });
      const p4 = ioCoordinator.enqueueWrite('fourth-normal', () => order.push('fourth-normal'), { priority: 'normal' });

      await Promise.all([p1, p2, p3, p4]);
      // Note: p1 starts pumping immediately if activeWrite was false, so p1 runs first; remaining queue is sorted urgent -> normal -> low
      assert.equal(order[0], 'first-low');
      assert.equal(order[1], 'third-urgent');
      assert.equal(order[2], 'fourth-normal');
      assert.equal(order[3], 'second-low');
    });

    it('supports writeInChunks with AbortSignal and concurrent dbRead stress', async () => {
      const items = Array.from({ length: 25 }, (_, i) => i);
      const inserted: number[] = [];

      const count = await ioCoordinator.writeInChunks(
        'chunk-test',
        items,
        10,
        (slice) => {
          inserted.push(...slice);
        },
        { priority: 'normal' },
      );
      assert.equal(count, 25);
      assert.equal(inserted.length, 25);

      // Abort mid-way
      const ac = new AbortController();
      await assert.rejects(
        () =>
          ioCoordinator.writeInChunks(
            'abort-test',
            items,
            5,
            (slice) => {
              if (slice[0] >= 5) ac.abort();
            },
            { signal: ac.signal },
          ),
        /AbortError/,
      );

      // Concurrent read + write stress
      const writes = Array.from({ length: 20 }, (_, i) =>
        ioCoordinator.enqueueWrite(`stress-${i}`, (_w, stmt) => {
          stmt(
            `INSERT OR REPLACE INTO preferences (user_id, items_per_page, density) VALUES (?, ?, 'compact')`,
          ).run(USER_1, 20 + i);
        }),
      );
      const reads = Array.from({ length: 40 }, (_, i) =>
        ioCoordinator.dbRead(`read-stress-${i}`, (_r, stmt) =>
          stmt('SELECT items_per_page FROM preferences WHERE user_id = ?').get(USER_1),
        ),
      );
      await Promise.all(writes);
      await ioCoordinator.drain(2000);
      assert.equal(reads.length, 40);
      assert.ok(ioCoordinator.getMetrics().totalWrites >= 20);
      assert.ok(ioCoordinator.getMetrics().totalReads >= 40);
    });
  });

  describe('3. resourceGuard — Stream, Activity & Drive Backoff Gating', () => {
    it('enforces priority rules against active streams, user activity, and drive backoff', () => {
      // Recent activity -> low blocked by user_active, urgent/normal allowed
      resourceGuard.markActivity(USER_1);
      assert.equal(resourceGuard.getUserLastActivity(USER_1) > 0, true);
      assert.deepEqual(resourceGuard.canDispatch('db', 'low'), { allowed: false, reason: 'user_active' });
      assert.equal(resourceGuard.canDispatch('db', 'normal').allowed, true);
      assert.equal(resourceGuard.canDispatch('db', 'urgent').allowed, true);

      // Active media stream blocks low even if idle
      resourceGuard.beginStream();
      assert.equal(resourceGuard.getTelemetry().activeMediaStreams, 1);
      assert.deepEqual(resourceGuard.canDispatch('cpu', 'low'), {
        allowed: false,
        reason: 'active_media_stream',
      });
      resourceGuard.endStream();
      assert.equal(resourceGuard.getTelemetry().activeMediaStreams, 0);

      // Drive backoff blocks 'io' pool
      resourceGuard.reportDriveBackoff(5000);
      const ioCheck = resourceGuard.canDispatch('io', 'urgent');
      assert.equal(ioCheck.allowed, false);
      assert.equal(ioCheck.reason, 'drive_backoff');
      // Reset driveBackoffUntil for subsequent tests
      (resourceGuard as any).driveBackoffUntil = 0;
    });
  });

  describe('4. eventBus — Subscriptions, Connection Caps, Emit & Stop', () => {
    it('enforces MAX_USER_CONNECTIONS=8 and MAX_CHANNEL_CONNECTIONS=10, delivers events, and cleans up', () => {
      const userPairs = Array.from({ length: 9 }, () => createMockSsePair());
      for (const p of userPairs) {
        eventBus.subscribeUser('sse-u1', p.req, p.res);
      }
      // First connection evicted when 9th subscribed
      assert.equal(userPairs[0].res.isEnded(), true);
      assert.equal(userPairs[8].res.isEnded(), false);
      assert.equal(eventBus.getStats().userConnections, 8);

      eventBus.emitToUser('sse-u1', 'catalog:delta', { version: 99 });
      assert.ok(userPairs[8].res.getChunks().some((c: string) => c.includes('event: catalog:delta') && c.includes('"version":99')));

      // Close one client via req.emit('close')
      userPairs[8].req.emit('close');
      assert.equal(eventBus.getStats().userConnections, 7);

      // Live channel cap = 10
      const chanPairs = Array.from({ length: 11 }, () => createMockSsePair());
      for (const p of chanPairs) {
        eventBus.subscribeLiveChannel('chan-cap', p.req, p.res);
      }
      assert.equal(chanPairs[0].res.isEnded(), true);
      assert.equal(chanPairs[10].res.isEnded(), false);
      assert.equal(eventBus.getStats().liveConnections, 10);

      eventBus.emitToLiveChannel('chan-cap', 'live:state', { isPlaying: true });
      assert.ok(chanPairs[10].res.getChunks().some((c: string) => c.includes('event: live:state')));

      eventBus.stop();
      const afterStop = eventBus.getStats();
      assert.equal(afterStop.userConnections, 0);
      assert.equal(afterStop.liveConnections, 0);
    });
  });

  describe('5. jobOrchestrator — Dedup, Priority Bump, Recovery, Cancel, Pause/Resume & Retry/Backoff', () => {
    it('deduplicates queued jobs, bumps priority, recovers interrupted jobs, and cancels jobs', () => {
      jobOrchestrator.pausePool('cpu');
      const j1 = jobOrchestrator.enqueue({ userId: USER_1, type: 'semantic-classify', priority: 20 });
      const j2 = jobOrchestrator.enqueue({ userId: USER_1, type: 'semantic-classify', priority: 90 });
      assert.equal(j2.id, j1.id);
      assert.equal(j2.priority, 90);

      // Simulate interrupted running job -> recoverInterruptedJobs()
      db.prepare(`UPDATE background_jobs SET status = 'running' WHERE id = ?`).run(j1.id);
      jobOrchestrator.recoverInterruptedJobs();
      const recovered = db.prepare('SELECT status FROM background_jobs WHERE id = ?').get(j1.id) as { status: string };
      assert.equal(recovered.status, 'queued');

      // Cancel job
      const cancelled = jobOrchestrator.cancelJob(USER_1, j1.id);
      assert.equal(cancelled, true);
      const afterCancel = db.prepare('SELECT status FROM background_jobs WHERE id = ?').get(j1.id) as { status: string };
      assert.equal(afterCancel.status, 'cancelled');
      jobOrchestrator.resumePool('cpu');
    });

    it('handles pausePool/resumePool and retries failing jobs with exponential backoff before failing', async () => {
      // Clear any previous drive backoff & pause db/cpu pools so background ticks don't interfere
      (resourceGuard as any).driveBackoffUntil = 0;
      jobOrchestrator.pausePool('db');
      jobOrchestrator.pausePool('cpu');
      jobOrchestrator.pausePool('io');

      // Start orchestrator to enable dispatchAvailable
      jobOrchestrator.start();

      // Enqueue a drive-sync job for USER_1 (who has no Google Drive account -> fails with DriveAuthError)
      const failingJob = jobOrchestrator.enqueue({
        userId: USER_1,
        type: 'drive-sync',
        priority: 100,
        maxAttempts: 2,
        payload: { rootFolderId: 'non-existent-root', rootFolderName: 'FUNDOS', forceFull: true },
      });

      // While io pool is paused, job remains queued
      await new Promise((r) => setTimeout(r, 80));
      let row = db.prepare('SELECT status, attempts FROM background_jobs WHERE id = ?').get(failingJob.id) as any;
      assert.equal(row.status, 'queued');
      assert.equal(row.attempts, 0);

      // Resume io pool -> attempt 1 runs, fails, transitions back to 'queued' with future run_after backoff
      jobOrchestrator.resumePool('io');
      const deadline1 = Date.now() + 4000;
      while (Date.now() < deadline1) {
        row = db.prepare('SELECT status, attempts, run_after, error_message FROM background_jobs WHERE id = ?').get(failingJob.id) as any;
        if (row.attempts >= 1 && row.status === 'queued') break;
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.equal(row.attempts, 1);
      assert.equal(row.status, 'queued');
      assert.ok(row.run_after > Math.floor(Date.now() / 1000));
      assert.match(String(row.error_message), /Drive|Conta Google/i);

      // Force attempt 2 immediately -> reaches terminal 'failed'
      db.prepare('UPDATE background_jobs SET run_after = unixepoch() - 1 WHERE id = ?').run(failingJob.id);
      jobOrchestrator.tick();

      const deadline2 = Date.now() + 4000;
      while (Date.now() < deadline2) {
        row = db.prepare('SELECT status, attempts, finished_at FROM background_jobs WHERE id = ?').get(failingJob.id) as any;
        if (row.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.equal(row.status, 'failed');
      assert.equal(row.attempts, 2);
      assert.ok(row.finished_at !== null);

      jobOrchestrator.stop();
    });
  });
});
