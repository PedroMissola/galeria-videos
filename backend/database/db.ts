import Database from 'better-sqlite3';
import fs from 'node:fs';
import { DATA_DIR, DB_PATH } from '../config/paths.js';
import { logger } from '../utils/logger.js';
import { classifyVideoSpecs } from '../services/taxonomy.js';
import { classifyVideoMetadata } from '../services/videoClassifier.js';
import { applyEnterpriseSchema } from './enterpriseSchema.js';

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new Database(DB_PATH, { timeout: 8000 });

// Configure SQLite to handle transaction locks
if (typeof (db as any).configure !== 'function') {
  (db as any).configure = (option: string, value: any) => {
    if (option === 'busy_timeout') {
      db.pragma(`busy_timeout = ${Number(value)}`);
    }
  };
}
(db as any).configure('busy_timeout', 8000);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 8000');
db.pragma('temp_store = MEMORY');
db.pragma('cache_size = -16384');
db.pragma('mmap_size = 67108864');
db.pragma('wal_autocheckpoint = 1000');
db.pragma('journal_size_limit = 16777216');

let readDbInstance: Database.Database | null = null;
let migrationCompleted = false;

/**
 * Lazy read-only SQLite connection for concurrent WAL reads (OUT lane).
 * Falls back to primary db if DB_PATH does not exist yet or during bootstrap.
 */
export function getReadDb(): Database.Database {
  if (!migrationCompleted) return db;
  if (readDbInstance) return readDbInstance;

  try {
    if (!fs.existsSync(DB_PATH)) return db;
    const reader = new Database(DB_PATH, {
      readonly: true,
      fileMustExist: true,
      timeout: 8000,
    });
    reader.pragma('query_only = ON');
    reader.pragma('busy_timeout = 8000');
    reader.pragma('temp_store = MEMORY');
    reader.pragma('cache_size = -8192');
    reader.pragma('mmap_size = 67108864');
    readDbInstance = reader;
    return readDbInstance;
  } catch (err) {
    logger.warn('Failed to initialize read-only SQLite connection, falling back to primary db', {
      err: (err as Error).message,
    });
    return db;
  }
}

export function closeDatabases(): void {
  if (readDbInstance) {
    try {
      readDbInstance.close();
    } catch (err) {
      logger.warn('Error closing readDb', { err: (err as Error).message });
    }
    readDbInstance = null;
  }
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.pragma('optimize');
    db.close();
  } catch (err) {
    logger.warn('Error closing primary db', { err: (err as Error).message });
  }
}

export function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      sub          TEXT PRIMARY KEY,
      email        TEXT,
      display_name TEXT,
      photo_url    TEXT,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS root_folders (
      user_id    TEXT NOT NULL,
      id         TEXT NOT NULL,
      name       TEXT NOT NULL,
      parent_id  TEXT,
      path       TEXT NOT NULL,
      PRIMARY KEY (user_id, id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS subfolders (
      user_id     TEXT NOT NULL,
      id          TEXT NOT NULL,
      name        TEXT NOT NULL,
      parent_id   TEXT,
      path        TEXT NOT NULL,
      video_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_subfolders_user ON subfolders(user_id);

    CREATE TABLE IF NOT EXISTS videos (
      user_id            TEXT NOT NULL,
      id                 TEXT NOT NULL,
      name               TEXT NOT NULL,
      mime_type          TEXT NOT NULL,
      size_bytes         INTEGER NOT NULL DEFAULT 0,
      created_time       TEXT,
      modified_time      TEXT,
      thumbnail_link     TEXT,
      web_view_link      TEXT,
      web_content_link   TEXT,
      width              INTEGER NOT NULL DEFAULT 0,
      height             INTEGER NOT NULL DEFAULT 0,
      duration_seconds   REAL NOT NULL DEFAULT 0,
      folder_id          TEXT,
      folder_name        TEXT,
      folder_path        TEXT,
      resolution_label   TEXT,
      aspect_ratio_label TEXT,
      is_ultrawide       INTEGER NOT NULL DEFAULT 0,
      is_4k              INTEGER NOT NULL DEFAULT 0,
      is_1440p           INTEGER NOT NULL DEFAULT 0,
      is_1080p           INTEGER NOT NULL DEFAULT 0,
      is_720p            INTEGER NOT NULL DEFAULT 0,
      is_vertical        INTEGER NOT NULL DEFAULT 0,
      cached_at          INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_videos_user   ON videos(user_id);
    CREATE INDEX IF NOT EXISTS idx_videos_folder ON videos(user_id, folder_id);

    CREATE TABLE IF NOT EXISTS favorites (
      user_id    TEXT NOT NULL,
      video_id   TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, video_id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS preferences (
      user_id        TEXT PRIMARY KEY,
      items_per_page INTEGER NOT NULL DEFAULT 20,
      density        TEXT    NOT NULL DEFAULT 'normal',
      updated_at     INTEGER NOT NULL DEFAULT (unixepoch()),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ndi_playlist (
      user_id  TEXT NOT NULL,
      position INTEGER NOT NULL,
      video_id TEXT NOT NULL,
      PRIMARY KEY (user_id, position),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS live_channels (
      channel                 TEXT PRIMARY KEY,
      user_id                 TEXT NOT NULL,
      video_id                TEXT,
      current_time            REAL NOT NULL DEFAULT 0,
      is_playing              INTEGER NOT NULL DEFAULT 0,
      is_muted                INTEGER NOT NULL DEFAULT 1,
      volume                  REAL NOT NULL DEFAULT 1,
      is_looping              INTEGER NOT NULL DEFAULT 1,
      access_token            TEXT,
      access_token_expires_at INTEGER,
      video_config            TEXT,
      updated_at              INTEGER NOT NULL DEFAULT (unixepoch()),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_live_channels_user ON live_channels(user_id);

    CREATE TABLE IF NOT EXISTS video_pipeline_metadata (
      user_id               TEXT NOT NULL,
      video_id              TEXT NOT NULL,
      nome_arquivo          TEXT NOT NULL,
      nome_principal        TEXT NOT NULL,
      formato_resolucao     TEXT NOT NULL,
      tags_extraidas        TEXT NOT NULL,
      tags_classificadas    TEXT NOT NULL,
      categoria_agrupamento TEXT NOT NULL,
      extensao              TEXT NOT NULL,
      prefixo               TEXT,
      sufixo                TEXT,
      is_regex_valid        INTEGER NOT NULL DEFAULT 1,
      processed_at          INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, video_id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_vpm_user_cat ON video_pipeline_metadata(user_id, categoria_agrupamento);
    CREATE INDEX IF NOT EXISTS idx_vpm_nome_prin ON video_pipeline_metadata(user_id, nome_principal);
    CREATE INDEX IF NOT EXISTS idx_vpm_resolucao ON video_pipeline_metadata(user_id, formato_resolucao);

    CREATE TABLE IF NOT EXISTS pipeline_scheduler_runs (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at       INTEGER NOT NULL,
      finished_at      INTEGER,
      status           TEXT NOT NULL,
      trigger_type     TEXT NOT NULL,
      videos_processed INTEGER NOT NULL DEFAULT 0,
      clusters_count   INTEGER NOT NULL DEFAULT 0,
      top_names_count  INTEGER NOT NULL DEFAULT 0,
      duration_ms      INTEGER NOT NULL DEFAULT 0,
      error_message    TEXT,
      summary_json     TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_psr_started ON pipeline_scheduler_runs(started_at DESC);

    CREATE TABLE IF NOT EXISTS drive_sync_state (
      user_id                 TEXT PRIMARY KEY,
      root_folder_id          TEXT NOT NULL,
      root_folder_name        TEXT NOT NULL,
      start_page_token        TEXT,
      last_full_sync_at       INTEGER,
      last_incremental_sync_at INTEGER,
      updated_at              INTEGER NOT NULL DEFAULT (unixepoch()),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scan_jobs (
      id                 TEXT PRIMARY KEY,
      user_id            TEXT NOT NULL,
      root_folder_id     TEXT NOT NULL,
      root_folder_name   TEXT NOT NULL,
      mode               TEXT NOT NULL,
      status             TEXT NOT NULL,
      phase              TEXT NOT NULL,
      folders_discovered INTEGER NOT NULL DEFAULT 0,
      videos_processed   INTEGER NOT NULL DEFAULT 0,
      videos_upserted    INTEGER NOT NULL DEFAULT 0,
      videos_deleted     INTEGER NOT NULL DEFAULT 0,
      cursor_state       TEXT,
      error_message      TEXT,
      started_at         INTEGER NOT NULL DEFAULT (unixepoch()),
      finished_at        INTEGER,
      updated_at         INTEGER NOT NULL DEFAULT (unixepoch()),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_scan_jobs_user_status ON scan_jobs(user_id, status, started_at DESC);
  `);

  // Ensure video_config and revocable key columns exist in live_channels
  try {
    const cols = db.pragma('table_info(live_channels)') as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has('video_config')) {
      db.exec('ALTER TABLE live_channels ADD COLUMN video_config TEXT;');
    }
    if (!colNames.has('key_version')) {
      db.exec('ALTER TABLE live_channels ADD COLUMN key_version INTEGER NOT NULL DEFAULT 1;');
    }
    if (!colNames.has('is_revoked')) {
      db.exec('ALTER TABLE live_channels ADD COLUMN is_revoked INTEGER NOT NULL DEFAULT 0;');
    }
    if (!colNames.has('expires_at')) {
      db.exec('ALTER TABLE live_channels ADD COLUMN expires_at INTEGER;');
    }
  } catch (err) {
    logger.warn('Failed to verify live_channels columns:', { err: String(err) });
  }

  // Ensure pipeline entity columns exist in videos table
  try {
    const videoCols = db.pragma('table_info(videos)') as Array<{ name: string }>;
    const colNames = new Set(videoCols.map((c) => c.name));

    if (!colNames.has('nome_principal')) {
      db.exec('ALTER TABLE videos ADD COLUMN nome_principal TEXT;');
    }
    if (!colNames.has('formato_resolucao')) {
      db.exec('ALTER TABLE videos ADD COLUMN formato_resolucao TEXT;');
    }
    if (!colNames.has('tags_extraidas')) {
      db.exec('ALTER TABLE videos ADD COLUMN tags_extraidas TEXT;');
    }
    if (!colNames.has('categoria_agrupamento')) {
      db.exec('ALTER TABLE videos ADD COLUMN categoria_agrupamento TEXT;');
    }
    if (!colNames.has('extensao')) {
      db.exec('ALTER TABLE videos ADD COLUMN extensao TEXT;');
    }
    if (!colNames.has('aspect_ratio_key')) {
      db.exec('ALTER TABLE videos ADD COLUMN aspect_ratio_key TEXT;');
    }
    if (!colNames.has('resolution_key')) {
      db.exec('ALTER TABLE videos ADD COLUMN resolution_key TEXT;');
    }
    if (!colNames.has('format_key')) {
      db.exec('ALTER TABLE videos ADD COLUMN format_key TEXT;');
    }
    if (!colNames.has('is_square')) {
      db.exec('ALTER TABLE videos ADD COLUMN is_square INTEGER NOT NULL DEFAULT 0;');
    }
    if (!colNames.has('is_4_3')) {
      db.exec('ALTER TABLE videos ADD COLUMN is_4_3 INTEGER NOT NULL DEFAULT 0;');
    }
    if (!colNames.has('md5_checksum')) {
      db.exec('ALTER TABLE videos ADD COLUMN md5_checksum TEXT;');
    }
    if (!colNames.has('seen_scan_id')) {
      db.exec('ALTER TABLE videos ADD COLUMN seen_scan_id TEXT;');
    }
  } catch (err) {
    logger.warn('Failed to verify videos pipeline columns:', { err: String(err) });
  }

  // Ensure seen_scan_id exists on subfolders
  try {
    const subCols = db.pragma('table_info(subfolders)') as Array<{ name: string }>;
    if (!subCols.some((c) => c.name === 'seen_scan_id')) {
      db.exec('ALTER TABLE subfolders ADD COLUMN seen_scan_id TEXT;');
    }
  } catch (err) {
    logger.warn('Failed to verify subfolders seen_scan_id column:', { err: String(err) });
  }

  // Ensure role column exists on users and bootstrap initial admin if none exists
  try {
    const userCols = db.pragma('table_info(users)') as Array<{ name: string }>;
    if (!userCols.some((c) => c.name === 'role')) {
      db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';");
    }
    const adminCount = (
      db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
    if (adminCount === 0) {
      db.prepare(
        `UPDATE users SET role = 'admin'
         WHERE sub = (SELECT sub FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1)`,
      ).run();
    }
  } catch (err) {
    logger.warn('Failed to verify users role column:', { err: String(err) });
  }

  // Idempotent backfill of canonical taxonomy & semantic columns for existing videos
  try {
    const pending = db
      .prepare(
        `SELECT user_id, id, name, width, height, nome_principal, tags_extraidas, categoria_agrupamento, extensao
         FROM videos
         WHERE format_key IS NULL OR aspect_ratio_key IS NULL OR resolution_key IS NULL`,
      )
      .all() as Array<any>;

    if (pending.length > 0) {
      const upd = db.prepare(
        `UPDATE videos SET
           width = ?, height = ?,
           aspect_ratio_key = ?, aspect_ratio_label = ?,
           resolution_key = ?, format_key = ?, resolution_label = ?,
           is_ultrawide = ?, is_4k = ?, is_1440p = ?, is_1080p = ?, is_720p = ?,
           is_vertical = ?, is_square = ?, is_4_3 = ?,
           nome_principal = COALESCE(nome_principal, ?),
           formato_resolucao = ?,
           tags_extraidas = COALESCE(tags_extraidas, ?),
           categoria_agrupamento = COALESCE(categoria_agrupamento, ?),
           extensao = COALESCE(extensao, ?)
         WHERE user_id = ? AND id = ?`,
      );

      db.transaction(() => {
        for (const row of pending) {
          const specs = classifyVideoSpecs(row.name, row.width, row.height);
          const meta = classifyVideoMetadata(row.name);
          upd.run(
            specs.width,
            specs.height,
            specs.aspectRatioKey,
            specs.aspectRatioLabel,
            specs.resolutionKey,
            specs.formatKey,
            specs.resolutionLabel,
            specs.isUltrawide ? 1 : 0,
            specs.is4K ? 1 : 0,
            specs.is1440p ? 1 : 0,
            specs.is1080p ? 1 : 0,
            specs.is720p ? 1 : 0,
            specs.isVertical ? 1 : 0,
            specs.isSquare ? 1 : 0,
            specs.is4_3 ? 1 : 0,
            meta.nomePrincipal,
            specs.formatKey,
            JSON.stringify(meta.tagsExtraidas),
            meta.categoriaAgrupamento,
            meta.extensao,
            row.user_id,
            row.id,
          );
        }
      })();
      logger.info('Backfilled canonical taxonomy for existing videos', { count: pending.length });
    }
  } catch (err) {
    logger.warn('Failed to backfill canonical taxonomy:', { err: String(err) });
  }

  // Ensure FTS5 virtual table, triggers, and complementary B-tree indexes exist
  try {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_videos_user_format ON videos(user_id, format_key);
      CREATE INDEX IF NOT EXISTS idx_videos_user_aspect ON videos(user_id, aspect_ratio_key);
      CREATE INDEX IF NOT EXISTS idx_videos_user_cat ON videos(user_id, categoria_agrupamento);
      CREATE INDEX IF NOT EXISTS idx_videos_user_created ON videos(user_id, created_time DESC);
      CREATE INDEX IF NOT EXISTS idx_videos_user_size ON videos(user_id, size_bytes DESC);

      CREATE VIRTUAL TABLE IF NOT EXISTS videos_fts USING fts5(
        name,
        nome_principal,
        tags_extraidas,
        categoria_agrupamento,
        folder_name,
        folder_path,
        format_key,
        resolution_label,
        content='videos',
        content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2'
      );

      CREATE TRIGGER IF NOT EXISTS videos_ai AFTER INSERT ON videos BEGIN
        INSERT INTO videos_fts(
          rowid, name, nome_principal, tags_extraidas, categoria_agrupamento,
          folder_name, folder_path, format_key, resolution_label
        ) VALUES (
          new.rowid, new.name, COALESCE(new.nome_principal, ''), COALESCE(new.tags_extraidas, ''),
          COALESCE(new.categoria_agrupamento, ''), COALESCE(new.folder_name, ''),
          COALESCE(new.folder_path, ''), COALESCE(new.format_key, ''), COALESCE(new.resolution_label, '')
        );
      END;

      CREATE TRIGGER IF NOT EXISTS videos_ad AFTER DELETE ON videos BEGIN
        INSERT INTO videos_fts(
          videos_fts, rowid, name, nome_principal, tags_extraidas, categoria_agrupamento,
          folder_name, folder_path, format_key, resolution_label
        ) VALUES (
          'delete', old.rowid, old.name, COALESCE(old.nome_principal, ''), COALESCE(old.tags_extraidas, ''),
          COALESCE(old.categoria_agrupamento, ''), COALESCE(old.folder_name, ''),
          COALESCE(old.folder_path, ''), COALESCE(old.format_key, ''), COALESCE(old.resolution_label, '')
        );
      END;

      DROP TRIGGER IF EXISTS videos_au;
      CREATE TRIGGER videos_au AFTER UPDATE OF name, nome_principal, tags_extraidas, categoria_agrupamento, folder_name, folder_path, format_key, resolution_label ON videos BEGIN
        INSERT INTO videos_fts(
          videos_fts, rowid, name, nome_principal, tags_extraidas, categoria_agrupamento,
          folder_name, folder_path, format_key, resolution_label
        ) VALUES (
          'delete', old.rowid, old.name, COALESCE(old.nome_principal, ''), COALESCE(old.tags_extraidas, ''),
          COALESCE(old.categoria_agrupamento, ''), COALESCE(old.folder_name, ''),
          COALESCE(old.folder_path, ''), COALESCE(old.format_key, ''), COALESCE(old.resolution_label, '')
        );
        INSERT INTO videos_fts(
          rowid, name, nome_principal, tags_extraidas, categoria_agrupamento,
          folder_name, folder_path, format_key, resolution_label
        ) VALUES (
          new.rowid, new.name, COALESCE(new.nome_principal, ''), COALESCE(new.tags_extraidas, ''),
          COALESCE(new.categoria_agrupamento, ''), COALESCE(new.folder_name, ''),
          COALESCE(new.folder_path, ''), COALESCE(new.format_key, ''), COALESCE(new.resolution_label, '')
        );
      END;
    `);

    const vidCount = (db.prepare('SELECT COUNT(*) AS c FROM videos').get() as { c: number }).c;
    const ftsDocCount = (db.prepare('SELECT COUNT(*) AS c FROM videos_fts_docsize').get() as { c: number }).c;
    if (vidCount !== ftsDocCount) {
      db.exec("INSERT INTO videos_fts(videos_fts) VALUES('rebuild');");
      logger.info('Rebuilt videos_fts index', { vidCount, previousFtsDocCount: ftsDocCount });
    }
  } catch (err) {
    logger.error('Failed to initialize FTS5 index:', { err: String(err) });
  }

  // Clear any legacy plaintext OAuth tokens from live_channels
  try {
    db.exec(`
      UPDATE live_channels
      SET access_token = NULL, access_token_expires_at = NULL
      WHERE access_token IS NOT NULL;
    `);
  } catch (err) {
    logger.warn('Failed to clear legacy live_channels tokens:', { err: String(err) });
  }

  // Autonomous worker orchestrator tables, catalog versioning, and query plan optimizations
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS background_jobs (
        id            TEXT PRIMARY KEY,
        user_id       TEXT,
        type          TEXT NOT NULL,
        pool          TEXT NOT NULL,
        priority      INTEGER NOT NULL DEFAULT 50,
        status        TEXT NOT NULL,
        payload_json  TEXT,
        result_json   TEXT,
        progress_json TEXT,
        attempts      INTEGER NOT NULL DEFAULT 0,
        max_attempts  INTEGER NOT NULL DEFAULT 3,
        run_after     INTEGER NOT NULL DEFAULT (unixepoch()),
        started_at    INTEGER,
        finished_at   INTEGER,
        error_message TEXT,
        created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
        updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
      );
      CREATE INDEX IF NOT EXISTS idx_bg_jobs_queue ON background_jobs(status, pool, priority DESC, run_after ASC);
      CREATE INDEX IF NOT EXISTS idx_bg_jobs_user ON background_jobs(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS catalog_meta (
        user_id              TEXT PRIMARY KEY,
        catalog_version      INTEGER NOT NULL DEFAULT 1,
        dirty_classify_count INTEGER NOT NULL DEFAULT 0,
        classifier_version   INTEGER NOT NULL DEFAULT 1,
        last_auto_sync_at    INTEGER,
        last_maintenance_at  INTEGER,
        updated_at           INTEGER NOT NULL DEFAULT (unixepoch())
      );

      UPDATE videos
      SET created_time = modified_time
      WHERE (created_time IS NULL OR created_time = '') AND modified_time IS NOT NULL;

      DROP INDEX IF EXISTS idx_videos_user;
      CREATE INDEX IF NOT EXISTS idx_videos_user_format_created ON videos(user_id, format_key, created_time DESC);
      CREATE INDEX IF NOT EXISTS idx_videos_user_folder_created ON videos(user_id, folder_id, created_time DESC);
    `);

    const autoVacuum = db.pragma('auto_vacuum', { simple: true });
    if (autoVacuum === 0) {
      db.pragma('auto_vacuum = INCREMENTAL');
      db.exec('VACUUM;');
      logger.info('Converted SQLite database to auto_vacuum = INCREMENTAL');
    }

    applyEnterpriseSchema(db);
    db.pragma('optimize');
    migrationCompleted = true;
  } catch (err) {
    logger.warn('Failed to apply orchestrator/index optimizations:', { err: String(err) });
  }

  logger.info('Database migrations applied successfully');
}

export function getCatalogVersion(userId: string): number {
  const row = db
    .prepare('SELECT catalog_version FROM catalog_meta WHERE user_id = ? LIMIT 1')
    .get(userId) as { catalog_version: number } | undefined;
  return row?.catalog_version ?? 1;
}

export function bumpCatalogVersion(
  userId: string,
  opts: { markDirtyCount?: number; resetDirty?: boolean; classifierVersion?: number } = {},
): number {
  const dirtyAdd = Math.max(0, opts.markDirtyCount ?? 0);
  const resetDirty = Boolean(opts.resetDirty);

  db.prepare(
    `INSERT INTO catalog_meta (user_id, catalog_version, dirty_classify_count, classifier_version, updated_at)
     VALUES (?, 2, ?, ?, unixepoch())
     ON CONFLICT(user_id) DO UPDATE SET
       catalog_version      = catalog_meta.catalog_version + 1,
       dirty_classify_count = CASE WHEN ? THEN 0 ELSE catalog_meta.dirty_classify_count + ? END,
       classifier_version   = COALESCE(?, catalog_meta.classifier_version),
       updated_at           = unixepoch()`,
  ).run(
    userId,
    resetDirty ? 0 : dirtyAdd,
    opts.classifierVersion ?? 1,
    resetDirty ? 1 : 0,
    dirtyAdd,
    opts.classifierVersion ?? null,
  );

  return getCatalogVersion(userId);
}

export const now = () => Math.floor(Date.now() / 1000);