import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// In dev:  <root>/backend/config        -> ../.. is <root>
// In prod: <root>/dist/backend/config   -> ../.. is <root>/dist -> ../../.. is <root>
const twoLevelsUp = path.resolve(__dirname, '../..');
export const PROJECT_ROOT =
  path.basename(twoLevelsUp) === 'dist' ? path.resolve(twoLevelsUp, '..') : twoLevelsUp;

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.cwd(), process.env.DATA_DIR)
  : path.join(PROJECT_ROOT, 'data');

export const DB_PATH = path.join(DATA_DIR, 'gallery.db');
export const DB_WAL_PATH = path.join(DATA_DIR, 'gallery.db-wal');
export const THUMB_CACHE_DIR = path.join(DATA_DIR, 'thumbnails');
export const MEDIA_CACHE_DIR = path.join(DATA_DIR, 'media-cache');
export const MEDIA_FASTSTART_DIR = path.join(DATA_DIR, 'media-faststart');
export const MEDIA_HLS_DIR = path.join(DATA_DIR, 'media-hls');
export const FRONTEND_DIST_DIR = path.join(PROJECT_ROOT, 'dist', 'frontend');
