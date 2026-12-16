import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import dotenv from 'dotenv';
import { HybridSearchEngine, type CatalogVideoRecord } from '../../backend/ml/layerC_search.js';
import type { PersistedMlModel } from '../../backend/ml/catalogStore.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ENV_PATH = path.join(PROJECT_ROOT, '.env');
const REAL_DB_PATH = path.join(PROJECT_ROOT, 'data', 'gallery.db');
const REAL_CATALOG_PATH = path.join(PROJECT_ROOT, 'videos_catalog.json');
const REAL_ML_MODEL_PATH = path.join(PROJECT_ROOT, 'data', 'ml', 'catalog_model.json');

function maskSecret(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return '<EMPTY>';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

describe('Live Local Environment Read-Only Probes', () => {
  it('1. passes npm run lint (frontend + backend tsc --noEmit) and npm run test:pipeline', () => {
    const lintRes = spawnSync('npm', ['run', 'lint'], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    console.log(`[LIVE PROBE] npm run lint exit=${lintRes.status}`);
    if (lintRes.stdout) console.log(lintRes.stdout.trim());
    if (lintRes.stderr) console.log(lintRes.stderr.trim());
    assert.equal(lintRes.status, 0, `npm run lint failed: ${lintRes.stderr || lintRes.stdout}`);

    const pipeRes = spawnSync('npm', ['run', 'test:pipeline'], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    console.log(`[LIVE PROBE] npm run test:pipeline exit=${pipeRes.status}`);
    if (pipeRes.stdout) console.log(pipeRes.stdout.trim());
    if (pipeRes.stderr) console.log(pipeRes.stderr.trim());
    assert.equal(pipeRes.status, 0, `npm run test:pipeline failed: ${pipeRes.stderr || pipeRes.stdout}`);
  });

  it('2. inspects .env safely (masked secrets + duplicate key detection)', () => {
    assert.equal(fs.existsSync(ENV_PATH), true, '.env must exist in workspace');
    const rawEnv = fs.readFileSync(ENV_PATH, 'utf8');
    const parsed = dotenv.parse(rawEnv);

    const keyOccurrences = new Map<string, number>();
    for (const line of rawEnv.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (m) {
        keyOccurrences.set(m[1], (keyOccurrences.get(m[1]) || 0) + 1);
      }
    }
    const duplicates = Array.from(keyOccurrences.entries())
      .filter(([, count]) => count > 1)
      .map(([k, count]) => `${k}(x${count})`);

    const maskedSummary = {
      NODE_ENV: parsed.NODE_ENV || '<UNSET>',
      PORT: parsed.PORT || '<UNSET>',
      APP_URL: parsed.APP_URL || '<UNSET>',
      DATA_DIR: parsed.DATA_DIR || '<UNSET>',
      BETTER_AUTH_URL: parsed.BETTER_AUTH_URL || '<UNSET>',
      BETTER_AUTH_SECRET: parsed.BETTER_AUTH_SECRET ? maskSecret(parsed.BETTER_AUTH_SECRET) : '<UNSET>',
      GOOGLE_CLIENT_ID: parsed.GOOGLE_CLIENT_ID ? maskSecret(parsed.GOOGLE_CLIENT_ID) : '<UNSET>',
      GOOGLE_CLIENT_SECRET: parsed.GOOGLE_CLIENT_SECRET ? maskSecret(parsed.GOOGLE_CLIENT_SECRET) : '<UNSET>',
      LIVE_CHANNEL_SECRET: parsed.LIVE_CHANNEL_SECRET ? maskSecret(parsed.LIVE_CHANNEL_SECRET) : '<UNSET>',
      duplicates,
    };
    console.log(`[LIVE PROBE] .env summary (masked): ${JSON.stringify(maskedSummary)}`);

    assert.ok(parsed.BETTER_AUTH_SECRET && parsed.BETTER_AUTH_SECRET.length >= 16);
    assert.ok(parsed.GOOGLE_CLIENT_ID && parsed.GOOGLE_CLIENT_ID.includes('.'));
    assert.ok(parsed.GOOGLE_CLIENT_SECRET && parsed.GOOGLE_CLIENT_SECRET.length > 0);
  });

  it('3. probes real data/gallery.db in strictly READ-ONLY mode (quick_check, FK, FTS5, stats & subfolder parity)', () => {
    assert.equal(fs.existsSync(REAL_DB_PATH), true, 'data/gallery.db must exist');
    const statBefore = fs.statSync(REAL_DB_PATH);

    const roDb = new Database(REAL_DB_PATH, { readonly: true, fileMustExist: true });
    try {
      const quickCheck = String(roDb.pragma('quick_check(10)', { simple: true }));
      const fkErrors = roDb.pragma('foreign_key_check') as unknown[];
      const videosCount = (roDb.prepare('SELECT COUNT(*) AS c FROM videos').get() as { c: number }).c;
      const subfoldersCount = (roDb.prepare('SELECT COUNT(*) AS c FROM subfolders').get() as { c: number }).c;
      const ftsDocCount = (roDb.prepare('SELECT COUNT(*) AS c FROM videos_fts_docsize').get() as { c: number }).c;
      const statsTotal = (
        roDb.prepare('SELECT COALESCE(SUM(total_videos), 0) AS c FROM user_catalog_stats').get() as { c: number }
      ).c;
      const subfolderDrift = (
        roDb
          .prepare(
            `SELECT COUNT(*) AS c FROM subfolders s
             WHERE s.video_count != (
               SELECT COUNT(*) FROM videos v WHERE v.user_id = s.user_id AND v.folder_id = s.id
             )`,
          )
          .get() as { c: number }
      ).c;

      console.log(
        `[LIVE PROBE] gallery.db (readonly): quickCheck=${quickCheck}, fkErrors=${fkErrors.length}, videos=${videosCount}, subfolders=${subfoldersCount}, ftsDocs=${ftsDocCount}, statsTotal=${statsTotal}, subfolderDrift=${subfolderDrift}`,
      );

      assert.equal(quickCheck.toLowerCase(), 'ok');
      assert.equal(fkErrors.length, 0);
      assert.ok(videosCount > 0);
      assert.equal(ftsDocCount, videosCount, 'FTS5 doc count parity');
      assert.equal(statsTotal, videosCount, 'user_catalog_stats parity');
      assert.equal(subfolderDrift, 0, 'subfolders.video_count parity');
    } finally {
      roDb.close();
    }

    const statAfter = fs.statSync(REAL_DB_PATH);
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs, 'Real gallery.db mtime must remain untouched');
  });

  it('4. loads real data/ml/catalog_model.json & videos_catalog.json via HybridSearchEngine (read-only)', () => {
    assert.equal(fs.existsSync(REAL_CATALOG_PATH), true, 'videos_catalog.json must exist');
    assert.equal(fs.existsSync(REAL_ML_MODEL_PATH), true, 'data/ml/catalog_model.json must exist');

    const catalogRaw = JSON.parse(fs.readFileSync(REAL_CATALOG_PATH, 'utf8')) as {
      videos: CatalogVideoRecord[];
    };
    const modelRaw = JSON.parse(fs.readFileSync(REAL_ML_MODEL_PATH, 'utf8')) as PersistedMlModel;

    assert.ok(Array.isArray(catalogRaw.videos) && catalogRaw.videos.length > 0);
    assert.ok(modelRaw.layerA.familyCentroids.length > 0);
    assert.ok(modelRaw.layerB_sgd.stepCount > 0);

    const engine = new HybridSearchEngine(catalogRaw.videos);
    const res = engine.search('dourado', {}, 10);
    console.log(
      `[LIVE PROBE] HybridSearchEngine loaded ${catalogRaw.videos.length} items, ${modelRaw.layerA.familyCentroids.length} families, SGD steps=${modelRaw.layerB_sgd.stepCount}; query="dourado" total=${res.total}`,
    );
    assert.ok(res.total > 0, 'Bilingual search for "dourado" should return matches');
  });

  it('5. probes external Google Drive/OAuth network reachability (https://www.googleapis.com/generate_204)', async () => {
    const start = Date.now();
    let reachable = false;
    let status = 0;
    let detail = '';

    try {
      const res = await fetch('https://www.googleapis.com/generate_204', {
        signal: AbortSignal.timeout(4000),
      });
      status = res.status;
      reachable = res.ok || res.status === 204;
      detail = `HTTP ${res.status} in ${Date.now() - start}ms`;
    } catch (err: any) {
      detail = `UNREACHABLE (${err?.name || 'Error'}: ${err?.message || String(err)}) after ${Date.now() - start}ms`;
    }

    console.log(`[LIVE PROBE] External Google API reachability: reachable=${reachable}, detail=${detail}`);
    assert.equal(typeof reachable, 'boolean');
    assert.ok(detail.length > 0);
    if (reachable) {
      assert.equal(status, 204);
    }
  });
});
