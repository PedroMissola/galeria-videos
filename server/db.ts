import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from './logger.js';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), '.data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new Database(path.join(DATA_DIR, 'gallery.db'), { timeout: 5000 });

// Configure SQLite to handle transaction locks
if (typeof (db as any).configure !== 'function') {
  (db as any).configure = (option: string, value: any) => {
    if (option === 'busy_timeout') {
      db.pragma(`busy_timeout = ${Number(value)}`);
    }
  };
}
(db as any).configure('busy_timeout', 5000);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 5000');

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
  `);

  // Ensure video_config column exists in existing database
  try {
    const cols = db.pragma('table_info(live_channels)') as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'video_config')) {
      db.exec('ALTER TABLE live_channels ADD COLUMN video_config TEXT;');
    }
  } catch (err) {
    logger.warn('Failed to verify live_channels video_config column:', { err: String(err) });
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
  } catch (err) {
    logger.warn('Failed to verify videos pipeline columns:', { err: String(err) });
  }

  // Sanitization: Ensure all videos are 16:9 widescreen or ultrawide (no 9:16 vertical)
  try {
    db.exec(`
      UPDATE videos SET is_vertical = 0 WHERE is_vertical != 0;
      UPDATE videos SET aspect_ratio_label = '16:9 Widescreen' WHERE aspect_ratio_label LIKE '%9:16%' OR aspect_ratio_label LIKE '%Vertical%';
      UPDATE videos SET width = 1920, height = 1080 WHERE width = 1080 AND height = 1920;
    `);
  } catch (err) {
    logger.warn('Failed to sanitize vertical videos in SQLite:', { err: String(err) });
  }

  logger.info('Database migrations applied successfully');
}

export const now = () => Math.floor(Date.now() / 1000);