import type Database from 'better-sqlite3';
import { logger } from '../utils/logger.js';
import { contentKeySql } from '../services/contentKey.js';

export interface DbReadWriteMetrics {
  totalReads: number;
  totalWrites: number;
  writeQueueDepth: number;
  activeWrite: boolean;
  busyRetries: number;
  slowQueriesCount: number;
  avgReadMs: number;
  avgWriteMs: number;
  maxWriteMs: number;
  recentSlowQueries: Array<{ label: string; durationMs: number; at: number }>;
}

export interface IntegrityAuditReport {
  ok: boolean;
  quickCheck: string;
  foreignKeyErrors: number;
  ftsDrift: boolean;
  countersDrifted: boolean;
  orphansCleaned: number;
  durationMs: number;
}

export interface DatabaseHealthSnapshot {
  dbSizeMB: number;
  walSizeMB: number;
  pageCount: number;
  pageSize: number;
  freelistCount: number;
  autoVacuumMode: number;
  viewsCount: number;
  triggersCount: number;
  indexesCount: number;
  io: DbReadWriteMetrics;
  lastIntegrityCheck: {
    ok: boolean;
    at: number;
    durationMs: number;
    details?: Record<string, any> | null;
  } | null;
  lastBackup: {
    file: string | null;
    at: number;
  } | null;
}

const DUP_SIGNATURE_SQL = `COALESCE(
  NULLIF(md5_checksum, ''),
  LOWER(
    REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(name, ' 4K', ''), ' 1080p', ''), ' 720p', ''), ' 1440p', ''), ' UHD', '')
  ) || '|' || CAST(CAST(ROUND(duration_seconds) AS INTEGER) AS TEXT)
)`;

export function computeDupSignatureJs(
  name: string,
  durationSeconds: number,
  md5Checksum?: string | null,
): string {
  if (md5Checksum && md5Checksum.trim()) {
    return md5Checksum.trim();
  }
  const norm = name
    .replaceAll(' 4K', '')
    .replaceAll(' 1080p', '')
    .replaceAll(' 720p', '')
    .replaceAll(' 1440p', '')
    .replaceAll(' UHD', '')
    .toLowerCase();
  return `${norm}|${Math.round(durationSeconds || 0)}`;
}

export function logDbAuditEvent(
  database: Database.Database,
  eventType: string,
  severity: 'info' | 'warn' | 'error',
  durationMs: number,
  details?: Record<string, unknown>,
): void {
  try {
    database
      .prepare(
        `INSERT INTO db_audit_log (event_type, severity, duration_ms, details_json)
         VALUES (?, ?, ?, ?)`,
      )
      .run(eventType, severity, Math.round(durationMs), details ? JSON.stringify(details) : null);
  } catch (err) {
    logger.warn('Failed to write db_audit_log entry', {
      eventType,
      error: (err as Error).message,
    });
  }
}

export function reconcileCatalogCounters(database: Database.Database): {
  usersReconciled: number;
  subfoldersAdjusted: number;
} {
  let usersReconciled = 0;
  let subfoldersAdjusted = 0;

  database.transaction(() => {
    const userRows = database
      .prepare(
        `SELECT sub AS user_id FROM users
         UNION
         SELECT DISTINCT user_id FROM videos
         UNION
         SELECT DISTINCT user_id FROM favorites`,
      )
      .all() as Array<{ user_id: string }>;

    const upsertStats = database.prepare(
      `INSERT INTO user_catalog_stats (
         user_id, total_videos, total_bytes, total_seconds, favorites_count,
         count_4k, count_1440p, count_1080p, count_720p,
         count_ultrawide, count_vertical, count_square, count_4_3,
         last_cached_at, updated_at
       )
       SELECT
         ?,
         COUNT(*),
         COALESCE(SUM(size_bytes), 0),
         COALESCE(SUM(duration_seconds), 0),
         (SELECT COUNT(*) FROM favorites f WHERE f.user_id = ?),
         COALESCE(SUM(CASE WHEN is_4k = 1 THEN 1 ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN is_1440p = 1 THEN 1 ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN is_1080p = 1 THEN 1 ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN is_720p = 1 THEN 1 ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN is_ultrawide = 1 THEN 1 ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN is_vertical = 1 THEN 1 ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN is_square = 1 THEN 1 ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN is_4_3 = 1 THEN 1 ELSE 0 END), 0),
         MAX(cached_at),
         unixepoch()
       FROM videos
       WHERE user_id = ?
       ON CONFLICT(user_id) DO UPDATE SET
         total_videos    = excluded.total_videos,
         total_bytes     = excluded.total_bytes,
         total_seconds   = excluded.total_seconds,
         favorites_count = excluded.favorites_count,
         count_4k        = excluded.count_4k,
         count_1440p     = excluded.count_1440p,
         count_1080p     = excluded.count_1080p,
         count_720p      = excluded.count_720p,
         count_ultrawide = excluded.count_ultrawide,
         count_vertical  = excluded.count_vertical,
         count_square    = excluded.count_square,
         count_4_3       = excluded.count_4_3,
         last_cached_at  = excluded.last_cached_at,
         updated_at      = unixepoch()`,
    );

    for (const u of userRows) {
      upsertStats.run(u.user_id, u.user_id, u.user_id);
      usersReconciled += 1;
    }

    const subInfo = database
      .prepare(
        `UPDATE subfolders
         SET video_count = (
           SELECT COUNT(*) FROM videos v
           WHERE v.user_id = subfolders.user_id AND v.folder_id = subfolders.id
         )
         WHERE video_count != (
           SELECT COUNT(*) FROM videos v
           WHERE v.user_id = subfolders.user_id AND v.folder_id = subfolders.id
         )`,
      )
      .run();
    subfoldersAdjusted = subInfo.changes;
  })();

  return { usersReconciled, subfoldersAdjusted };
}

export function applyEnterpriseSchema(database: Database.Database): void {
  // 1. Add dup_signature and ML 3-layer columns on videos if missing
  const videoCols = database.pragma('table_info(videos)') as Array<{ name: string }>;
  const existingCols = new Set(videoCols.map((c) => c.name));
  const mlColumns: Array<[string, string]> = [
    ['dup_signature', 'TEXT'],
    ['clean_name', 'TEXT'],
    ['theme_stem', 'TEXT'],
    ['ml_family', 'TEXT'],
    ['ml_subfamily', 'TEXT'],
    ['functional_category', 'TEXT'],
    ['colors_json', 'TEXT'],
    ['modifiers_json', 'TEXT'],
    ['language', 'TEXT'],
    ['media_status', "TEXT NOT NULL DEFAULT 'valid'"],
    ['name_format_mismatch', 'INTEGER NOT NULL DEFAULT 0'],
  ];

  for (const [col, def] of mlColumns) {
    if (!existingCols.has(col)) {
      database.exec(`ALTER TABLE videos ADD COLUMN ${col} ${def};`);
    }
  }

  database.exec(`
    UPDATE videos
    SET dup_signature = ${DUP_SIGNATURE_SQL}
    WHERE dup_signature IS NULL OR dup_signature = '';
  `);

  // 2. Materialized O(1) user catalog counters + operational audit log table
  database.exec(`
    CREATE TABLE IF NOT EXISTS user_catalog_stats (
      user_id         TEXT PRIMARY KEY,
      total_videos    INTEGER NOT NULL DEFAULT 0,
      total_bytes     INTEGER NOT NULL DEFAULT 0,
      total_seconds   REAL    NOT NULL DEFAULT 0,
      favorites_count INTEGER NOT NULL DEFAULT 0,
      count_4k        INTEGER NOT NULL DEFAULT 0,
      count_1440p     INTEGER NOT NULL DEFAULT 0,
      count_1080p     INTEGER NOT NULL DEFAULT 0,
      count_720p      INTEGER NOT NULL DEFAULT 0,
      count_ultrawide INTEGER NOT NULL DEFAULT 0,
      count_vertical  INTEGER NOT NULL DEFAULT 0,
      count_square    INTEGER NOT NULL DEFAULT 0,
      count_4_3       INTEGER NOT NULL DEFAULT 0,
      last_cached_at  INTEGER,
      updated_at      INTEGER NOT NULL DEFAULT (unixepoch()),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS db_audit_log (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type   TEXT NOT NULL,
      severity     TEXT NOT NULL DEFAULT 'info',
      duration_ms  INTEGER NOT NULL DEFAULT 0,
      details_json TEXT,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_db_audit_created ON db_audit_log(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_db_audit_type_created ON db_audit_log(event_type, created_at DESC);

    CREATE TABLE IF NOT EXISTS video_mirrors (
      user_id    TEXT NOT NULL,
      video_id   TEXT NOT NULL,
      url        TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, video_id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );
  `);

  // 3. Strategic covering & expression indexes
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_videos_user_dup_sig ON videos(user_id, dup_signature);
    DROP INDEX IF EXISTS idx_videos_user_content_key;
    CREATE INDEX IF NOT EXISTS idx_videos_user_content_key_v2 ON videos(user_id, ${contentKeySql('')});
    CREATE INDEX IF NOT EXISTS idx_videos_user_nome_prin ON videos(user_id, nome_principal);
    CREATE INDEX IF NOT EXISTS idx_videos_user_cat_created ON videos(user_id, categoria_agrupamento, created_time DESC);
    CREATE INDEX IF NOT EXISTS idx_videos_user_duration ON videos(user_id, duration_seconds DESC);
    CREATE INDEX IF NOT EXISTS idx_videos_user_name_nocase ON videos(user_id, name COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_videos_user_created_day ON videos(user_id, SUBSTR(created_time, 1, 10));
    CREATE INDEX IF NOT EXISTS idx_videos_user_status ON videos(user_id, media_status);
    CREATE INDEX IF NOT EXISTS idx_videos_user_family ON videos(user_id, ml_family, ml_subfamily);
    CREATE INDEX IF NOT EXISTS idx_videos_user_func_cat ON videos(user_id, functional_category);
    CREATE INDEX IF NOT EXISTS idx_videos_user_lang ON videos(user_id, language);
    CREATE INDEX IF NOT EXISTS idx_bg_jobs_type_status ON background_jobs(type, status, finished_at DESC);
  `);

  // 4. Consistency, O(1) rollup, dup_signature & cascade cleanup triggers
  // (videos_au for FTS5 is intentionally left untouched)
  database.exec(`
    DROP TRIGGER IF EXISTS videos_dup_sig_ai;
    CREATE TRIGGER videos_dup_sig_ai AFTER INSERT ON videos
    WHEN new.dup_signature IS NULL OR new.dup_signature = ''
    BEGIN
      UPDATE videos
      SET dup_signature = COALESCE(
        NULLIF(new.md5_checksum, ''),
        LOWER(
          REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(new.name, ' 4K', ''), ' 1080p', ''), ' 720p', ''), ' 1440p', ''), ' UHD', '')
        ) || '|' || CAST(CAST(ROUND(new.duration_seconds) AS INTEGER) AS TEXT)
      )
      WHERE user_id = new.user_id AND id = new.id;
    END;

    DROP TRIGGER IF EXISTS videos_dup_sig_au;
    CREATE TRIGGER videos_dup_sig_au AFTER UPDATE OF name, duration_seconds, md5_checksum ON videos
    BEGIN
      UPDATE videos
      SET dup_signature = COALESCE(
        NULLIF(new.md5_checksum, ''),
        LOWER(
          REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(new.name, ' 4K', ''), ' 1080p', ''), ' 720p', ''), ' 1440p', ''), ' UHD', '')
        ) || '|' || CAST(CAST(ROUND(new.duration_seconds) AS INTEGER) AS TEXT)
      )
      WHERE user_id = new.user_id AND id = new.id;
    END;

    DROP TRIGGER IF EXISTS videos_stats_ai;
    CREATE TRIGGER videos_stats_ai AFTER INSERT ON videos BEGIN
      INSERT INTO user_catalog_stats (
        user_id, total_videos, total_bytes, total_seconds, favorites_count,
        count_4k, count_1440p, count_1080p, count_720p,
        count_ultrawide, count_vertical, count_square, count_4_3,
        last_cached_at, updated_at
      ) VALUES (
        new.user_id, 1, new.size_bytes, new.duration_seconds, 0,
        new.is_4k, new.is_1440p, new.is_1080p, new.is_720p,
        new.is_ultrawide, new.is_vertical, new.is_square, new.is_4_3,
        new.cached_at, unixepoch()
      )
      ON CONFLICT(user_id) DO UPDATE SET
        total_videos    = user_catalog_stats.total_videos + 1,
        total_bytes     = user_catalog_stats.total_bytes + new.size_bytes,
        total_seconds   = user_catalog_stats.total_seconds + new.duration_seconds,
        count_4k        = user_catalog_stats.count_4k + new.is_4k,
        count_1440p     = user_catalog_stats.count_1440p + new.is_1440p,
        count_1080p     = user_catalog_stats.count_1080p + new.is_1080p,
        count_720p      = user_catalog_stats.count_720p + new.is_720p,
        count_ultrawide = user_catalog_stats.count_ultrawide + new.is_ultrawide,
        count_vertical  = user_catalog_stats.count_vertical + new.is_vertical,
        count_square    = user_catalog_stats.count_square + new.is_square,
        count_4_3       = user_catalog_stats.count_4_3 + new.is_4_3,
        last_cached_at  = MAX(COALESCE(user_catalog_stats.last_cached_at, 0), COALESCE(new.cached_at, 0)),
        updated_at      = unixepoch();

      UPDATE subfolders
      SET video_count = video_count + 1
      WHERE user_id = new.user_id AND id = new.folder_id AND new.folder_id IS NOT NULL;
    END;

    DROP TRIGGER IF EXISTS videos_stats_ad;
    CREATE TRIGGER videos_stats_ad AFTER DELETE ON videos BEGIN
      UPDATE user_catalog_stats SET
        total_videos    = MAX(0, total_videos - 1),
        total_bytes     = MAX(0, total_bytes - old.size_bytes),
        total_seconds   = MAX(0, total_seconds - old.duration_seconds),
        count_4k        = MAX(0, count_4k - old.is_4k),
        count_1440p     = MAX(0, count_1440p - old.is_1440p),
        count_1080p     = MAX(0, count_1080p - old.is_1080p),
        count_720p      = MAX(0, count_720p - old.is_720p),
        count_ultrawide = MAX(0, count_ultrawide - old.is_ultrawide),
        count_vertical  = MAX(0, count_vertical - old.is_vertical),
        count_square    = MAX(0, count_square - old.is_square),
        count_4_3       = MAX(0, count_4_3 - old.is_4_3),
        updated_at      = unixepoch()
      WHERE user_id = old.user_id;

      UPDATE subfolders
      SET video_count = MAX(0, video_count - 1)
      WHERE user_id = old.user_id AND id = old.folder_id AND old.folder_id IS NOT NULL;
    END;

    DROP TRIGGER IF EXISTS videos_stats_au;
    CREATE TRIGGER videos_stats_au AFTER UPDATE OF
      size_bytes, duration_seconds, folder_id,
      is_4k, is_1440p, is_1080p, is_720p,
      is_ultrawide, is_vertical, is_square, is_4_3, cached_at
    ON videos BEGIN
      UPDATE user_catalog_stats SET
        total_bytes     = MAX(0, total_bytes + (new.size_bytes - old.size_bytes)),
        total_seconds   = MAX(0, total_seconds + (new.duration_seconds - old.duration_seconds)),
        count_4k        = MAX(0, count_4k + (new.is_4k - old.is_4k)),
        count_1440p     = MAX(0, count_1440p + (new.is_1440p - old.is_1440p)),
        count_1080p     = MAX(0, count_1080p + (new.is_1080p - old.is_1080p)),
        count_720p      = MAX(0, count_720p + (new.is_720p - old.is_720p)),
        count_ultrawide = MAX(0, count_ultrawide + (new.is_ultrawide - old.is_ultrawide)),
        count_vertical  = MAX(0, count_vertical + (new.is_vertical - old.is_vertical)),
        count_square    = MAX(0, count_square + (new.is_square - old.is_square)),
        count_4_3       = MAX(0, count_4_3 + (new.is_4_3 - old.is_4_3)),
        last_cached_at  = MAX(COALESCE(last_cached_at, 0), COALESCE(new.cached_at, 0)),
        updated_at      = unixepoch()
      WHERE user_id = new.user_id;

      UPDATE subfolders
      SET video_count = MAX(0, video_count - 1)
      WHERE user_id = old.user_id
        AND id = old.folder_id
        AND old.folder_id IS NOT NULL
        AND COALESCE(old.folder_id, '') != COALESCE(new.folder_id, '');

      UPDATE subfolders
      SET video_count = video_count + 1
      WHERE user_id = new.user_id
        AND id = new.folder_id
        AND new.folder_id IS NOT NULL
        AND COALESCE(old.folder_id, '') != COALESCE(new.folder_id, '');
    END;

    DROP TRIGGER IF EXISTS favorites_stats_ai;
    CREATE TRIGGER favorites_stats_ai AFTER INSERT ON favorites BEGIN
      INSERT INTO user_catalog_stats (user_id, favorites_count, updated_at)
      VALUES (new.user_id, 1, unixepoch())
      ON CONFLICT(user_id) DO UPDATE SET
        favorites_count = user_catalog_stats.favorites_count + 1,
        updated_at      = unixepoch();
    END;

    DROP TRIGGER IF EXISTS favorites_stats_ad;
    CREATE TRIGGER favorites_stats_ad AFTER DELETE ON favorites BEGIN
      UPDATE user_catalog_stats
      SET favorites_count = MAX(0, favorites_count - 1),
          updated_at      = unixepoch()
      WHERE user_id = old.user_id;
    END;

    DROP TRIGGER IF EXISTS videos_cascade_cleanup_ad;
    CREATE TRIGGER videos_cascade_cleanup_ad AFTER DELETE ON videos BEGIN
      DELETE FROM favorites WHERE user_id = old.user_id AND video_id = old.id;
      DELETE FROM ndi_playlist WHERE user_id = old.user_id AND video_id = old.id;
      DELETE FROM video_pipeline_metadata WHERE user_id = old.user_id AND video_id = old.id;
      DELETE FROM video_mirrors WHERE user_id = old.user_id AND video_id = old.id;
    END;
  `);

  // 5. Enterprise analytical & operational views
  database.exec(`
    DROP VIEW IF EXISTS v_videos_enriched;
    CREATE VIEW v_videos_enriched AS
    SELECT
      v.*,
      vpm.prefixo AS pipeline_prefixo,
      vpm.sufixo AS pipeline_sufixo,
      vpm.is_regex_valid AS pipeline_regex_valid,
      vpm.tags_classificadas AS pipeline_tags_classificadas,
      sf.video_count AS folder_video_count
    FROM videos v
    LEFT JOIN video_pipeline_metadata vpm
      ON vpm.user_id = v.user_id AND vpm.video_id = v.id
    LEFT JOIN subfolders sf
      ON sf.user_id = v.user_id AND sf.id = v.folder_id;

    DROP VIEW IF EXISTS v_user_catalog_summary;
    CREATE VIEW v_user_catalog_summary AS
    SELECT
      ucs.*,
      cm.catalog_version,
      cm.dirty_classify_count,
      cm.classifier_version,
      cm.last_auto_sync_at,
      cm.last_maintenance_at,
      rf.id AS root_folder_id,
      rf.name AS root_folder_name,
      rf.path AS root_folder_path,
      dss.start_page_token,
      dss.last_full_sync_at,
      dss.last_incremental_sync_at
    FROM user_catalog_stats ucs
    LEFT JOIN catalog_meta cm ON cm.user_id = ucs.user_id
    LEFT JOIN root_folders rf ON rf.user_id = ucs.user_id
    LEFT JOIN drive_sync_state dss ON dss.user_id = ucs.user_id;

    DROP VIEW IF EXISTS v_user_format_distribution;
    CREATE VIEW v_user_format_distribution AS
    SELECT
      user_id,
      COALESCE(format_key, formato_resolucao, '1080P') AS format_key,
      COUNT(*) AS video_count,
      COALESCE(SUM(size_bytes), 0) AS total_bytes,
      COALESCE(SUM(duration_seconds), 0) AS total_seconds
    FROM videos
    WHERE COALESCE(media_status, 'valid') != 'corrupted'
    GROUP BY user_id, COALESCE(format_key, formato_resolucao, '1080P');

    DROP VIEW IF EXISTS v_user_duplicates;
    CREATE VIEW v_user_duplicates AS
    SELECT
      user_id,
      dup_signature,
      MIN(name) AS norm_name,
      COUNT(*) AS copies,
      COALESCE(SUM(size_bytes), 0) AS total_bytes,
      COALESCE(MAX(size_bytes), 0) AS max_size_bytes,
      MAX(0, COALESCE(SUM(size_bytes), 0) - COALESCE(MAX(size_bytes), 0)) AS wasted_bytes
    FROM videos
    WHERE dup_signature IS NOT NULL AND dup_signature != ''
      AND COALESCE(media_status, 'valid') = 'valid'
    GROUP BY user_id, dup_signature
    HAVING COUNT(*) > 1;

    DROP VIEW IF EXISTS v_user_timeline_daily;
    CREATE VIEW v_user_timeline_daily AS
    SELECT
      user_id,
      SUBSTR(created_time, 1, 10) AS day,
      COUNT(*) AS video_count,
      COALESCE(SUM(size_bytes), 0) AS total_bytes
    FROM videos
    WHERE created_time IS NOT NULL AND created_time != ''
    GROUP BY user_id, SUBSTR(created_time, 1, 10);

    DROP VIEW IF EXISTS v_user_top_themes;
    CREATE VIEW v_user_top_themes AS
    SELECT
      user_id,
      COALESCE(NULLIF(ml_family, ''), nome_principal) AS theme,
      COUNT(*) AS video_count,
      COALESCE(SUM(size_bytes), 0) AS total_bytes
    FROM videos
    WHERE COALESCE(media_status, 'valid') != 'corrupted'
      AND COALESCE(NULLIF(ml_family, ''), nome_principal) IS NOT NULL
      AND COALESCE(NULLIF(ml_family, ''), nome_principal) != ''
    GROUP BY user_id, COALESCE(NULLIF(ml_family, ''), nome_principal);

    DROP VIEW IF EXISTS v_jobs_health;
    CREATE VIEW v_jobs_health AS
    SELECT
      type,
      pool,
      COUNT(*) AS total_runs,
      SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_runs,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_runs,
      ROUND(AVG(CASE WHEN finished_at IS NOT NULL AND started_at IS NOT NULL THEN finished_at - started_at END), 2) AS avg_duration_sec
    FROM background_jobs
    WHERE created_at >= unixepoch() - 86400
    GROUP BY type, pool;
  `);

  // 6. Initial counter reconciliation if user_catalog_stats is empty or drifted
  const statsCount = (database.prepare('SELECT COUNT(*) AS c FROM user_catalog_stats').get() as { c: number }).c;
  const videosCount = (database.prepare('SELECT COUNT(*) AS c FROM videos').get() as { c: number }).c;
  const recordedTotal = (
    database.prepare('SELECT COALESCE(SUM(total_videos), 0) AS c FROM user_catalog_stats').get() as { c: number }
  ).c;

  if ((videosCount > 0 && statsCount === 0) || recordedTotal !== videosCount) {
    const rec = reconcileCatalogCounters(database);
    logger.info('Reconciled user_catalog_stats & subfolder counters', rec);
  }
}

export function runIntegrityAudit(database: Database.Database): IntegrityAuditReport {
  const start = performance.now();

  const quickRow = database.pragma('quick_check(10)', { simple: true }) as string;
  const quickOk = String(quickRow).toLowerCase() === 'ok';

  const fkErrors = (database.pragma('foreign_key_check') as unknown[]).length;

  const vidCount = (database.prepare('SELECT COUNT(*) AS c FROM videos').get() as { c: number }).c;
  const ftsDocCount = (database.prepare('SELECT COUNT(*) AS c FROM videos_fts_docsize').get() as { c: number }).c;
  const ftsDrift = vidCount !== ftsDocCount;

  const statsTotal = (
    database.prepare('SELECT COALESCE(SUM(total_videos), 0) AS c FROM user_catalog_stats').get() as { c: number }
  ).c;
  let countersDrifted = statsTotal !== vidCount;
  if (countersDrifted) {
    reconcileCatalogCounters(database);
  }

  let orphansCleaned = 0;
  database.transaction(() => {
    orphansCleaned += database
      .prepare(
        `DELETE FROM favorites
         WHERE NOT EXISTS (
           SELECT 1 FROM videos v WHERE v.user_id = favorites.user_id AND v.id = favorites.video_id
         )`,
      )
      .run().changes;

    orphansCleaned += database
      .prepare(
        `DELETE FROM ndi_playlist
         WHERE NOT EXISTS (
           SELECT 1 FROM videos v WHERE v.user_id = ndi_playlist.user_id AND v.id = ndi_playlist.video_id
         )`,
      )
      .run().changes;

    orphansCleaned += database
      .prepare(
        `DELETE FROM video_pipeline_metadata
         WHERE NOT EXISTS (
           SELECT 1 FROM videos v WHERE v.user_id = video_pipeline_metadata.user_id AND v.id = video_pipeline_metadata.video_id
         )`,
      )
      .run().changes;
  })();

  if (orphansCleaned > 0) {
    reconcileCatalogCounters(database);
  }

  const durationMs = Math.round(performance.now() - start);
  const ok = quickOk && fkErrors === 0 && !ftsDrift;

  const report: IntegrityAuditReport = {
    ok,
    quickCheck: String(quickRow),
    foreignKeyErrors: fkErrors,
    ftsDrift,
    countersDrifted,
    orphansCleaned,
    durationMs,
  };

  logDbAuditEvent(
    database,
    'integrity_check',
    ok ? 'info' : 'warn',
    durationMs,
    report as unknown as Record<string, unknown>,
  );

  return report;
}

export function getDatabaseHealthSnapshot(
  database: Database.Database,
  ioMetrics: DbReadWriteMetrics,
  walSizeMB = 0,
): DatabaseHealthSnapshot {
  const pageCount = Number(database.pragma('page_count', { simple: true }) || 0);
  const pageSize = Number(database.pragma('page_size', { simple: true }) || 4096);
  const freelistCount = Number(database.pragma('freelist_count', { simple: true }) || 0);
  const autoVacuumMode = Number(database.pragma('auto_vacuum', { simple: true }) || 0);

  const counts = database
    .prepare(
      `SELECT
         SUM(CASE WHEN type = 'view' THEN 1 ELSE 0 END) AS views_count,
         SUM(CASE WHEN type = 'trigger' THEN 1 ELSE 0 END) AS triggers_count,
         SUM(CASE WHEN type = 'index' THEN 1 ELSE 0 END) AS indexes_count
       FROM sqlite_master`,
    )
    .get() as { views_count: number; triggers_count: number; indexes_count: number };

  const lastIntegrityRow = database
    .prepare(
      `SELECT severity, duration_ms, details_json, created_at
       FROM db_audit_log
       WHERE event_type = 'integrity_check'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get() as
    | { severity: string; duration_ms: number; details_json: string | null; created_at: number }
    | undefined;

  const lastBackupRow = database
    .prepare(
      `SELECT details_json, created_at
       FROM db_audit_log
       WHERE event_type = 'backup'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get() as { details_json: string | null; created_at: number } | undefined;

  let integrityDetails: Record<string, any> | null = null;
  if (lastIntegrityRow?.details_json) {
    try {
      integrityDetails = JSON.parse(lastIntegrityRow.details_json);
    } catch {}
  }

  let backupFile: string | null = null;
  if (lastBackupRow?.details_json) {
    try {
      backupFile = JSON.parse(lastBackupRow.details_json)?.file ?? null;
    } catch {}
  }

  return {
    dbSizeMB: +((pageCount * pageSize) / (1024 * 1024)).toFixed(2),
    walSizeMB,
    pageCount,
    pageSize,
    freelistCount,
    autoVacuumMode,
    viewsCount: Number(counts?.views_count || 0),
    triggersCount: Number(counts?.triggers_count || 0),
    indexesCount: Number(counts?.indexes_count || 0),
    io: ioMetrics,
    lastIntegrityCheck: lastIntegrityRow
      ? {
          ok: lastIntegrityRow.severity === 'info' && (integrityDetails?.ok ?? true),
          at: lastIntegrityRow.created_at,
          durationMs: lastIntegrityRow.duration_ms,
          details: integrityDetails,
        }
      : null,
    lastBackup: lastBackupRow
      ? {
          file: backupFile,
          at: lastBackupRow.created_at,
        }
      : null,
  };
}
