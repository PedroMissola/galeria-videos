import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// ---------------------------------------------------------------------------
// CRITICAL SAFETY: Isolate DATA_DIR BEFORE importing any backend module
// ---------------------------------------------------------------------------
const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');
const REAL_DB_PATH = path.join(PROJECT_ROOT, 'data', 'gallery.db');
const REAL_ML_MODEL_PATH = path.join(PROJECT_ROOT, 'data', 'ml', 'catalog_model.json');
const REAL_ML_AUDIT_PATH = path.join(PROJECT_ROOT, 'data', 'ml', 'audit_report.json');

const realDbStatBefore = fs.existsSync(REAL_DB_PATH) ? fs.statSync(REAL_DB_PATH) : null;
const realModelStatBefore = fs.existsSync(REAL_ML_MODEL_PATH) ? fs.statSync(REAL_ML_MODEL_PATH) : null;

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galeria-api-test-'));
const tmpMlDir = path.join(tmpDataDir, 'ml');
fs.mkdirSync(tmpMlDir, { recursive: true });
if (fs.existsSync(REAL_ML_MODEL_PATH)) {
  fs.copyFileSync(REAL_ML_MODEL_PATH, path.join(tmpMlDir, 'catalog_model.json'));
}
if (fs.existsSync(REAL_ML_AUDIT_PATH)) {
  fs.copyFileSync(REAL_ML_AUDIT_PATH, path.join(tmpMlDir, 'audit_report.json'));
}

process.env.DATA_DIR = tmpDataDir;
process.env.NODE_ENV = 'development';
process.env.BETTER_AUTH_SECRET = 'audit-api-integration-secret-32chars!';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.APP_URL = 'http://localhost:3000';
delete process.env.LIVE_CHANNEL_SECRET;

const { DATA_DIR } = await import('../../backend/config/paths.js');
const { db, closeDatabases, migrate } = await import('../../backend/database/db.js');
const { ioCoordinator } = await import('../../backend/database/ioCoordinator.js');
const { auth, initAuthMigrations, reconcileLegacyUser } = await import('../../backend/auth/auth.js');
const { eventBus } = await import('../../backend/runtime/eventBus.js');
const { jobOrchestrator } = await import('../../backend/runtime/jobOrchestrator.js');
const app = (await import('../../backend/app.js')).default;

let server: http.Server;
let baseUrl = '';
let userAId = '';
let userACookie = '';
let userRLCookie = '';

async function createAuthedUser(email: string, name: string): Promise<{ userId: string; cookie: string }> {
  const ctx = await auth.$context;
  const created = await ctx.internalAdapter.createUser({ email, name, emailVerified: true });
  reconcileLegacyUser(created.id);
  const session = await ctx.internalAdapter.createSession(created.id);
  const sig = crypto.createHmac('sha256', ctx.secret).update(session.token).digest('base64');
  const cookie = `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${sig}`)}`;
  return { userId: created.id, cookie };
}

async function httpReq(
  pathname: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return await new Promise((resolve, reject) => {
    const u = new URL(pathname, baseUrl);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method: opts.method ?? 'GET',
        headers: opts.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

describe('API Integration, Auth, Security & Edge Cases Audit Suite', () => {
  before(async () => {
    assert.equal(path.resolve(DATA_DIR), path.resolve(tmpDataDir));
    migrate();
    await initAuthMigrations();

    const userA = await createAuthedUser('api-user-a@audit.local', 'API User A');
    userAId = userA.userId;
    userACookie = userA.cookie;

    const userRL = await createAuthedUser('api-user-rl@audit.local', 'API User RL');
    userRLCookie = userRL.cookie;

    // Seed folders and rich video dataset for User A
    db.prepare(`INSERT INTO root_folders (user_id, id, name, path) VALUES (?, 'root-1', 'FUNDOS', 'FUNDOS')`).run(userAId);
    db.prepare(`INSERT INTO subfolders (user_id, id, name, parent_id, path, video_count) VALUES (?, 'sub-1', 'Culto', 'root-1', 'FUNDOS/Culto', 0)`).run(userAId);

    const ins = db.prepare(
      `INSERT INTO videos (
         user_id, id, name, mime_type, size_bytes, created_time, width, height, duration_seconds,
         folder_id, folder_name, folder_path, aspect_ratio_key, resolution_key, format_key, formato_resolucao,
         is_4k, is_1080p, is_ultrawide, nome_principal, tags_extraidas, categoria_agrupamento, extensao,
         clean_name, ml_family, ml_subfamily, functional_category, colors_json, modifiers_json, language, media_status
       ) VALUES (?, ?, ?, 'video/mp4', ?, ?, ?, ?, ?, 'sub-1', 'Culto', 'FUNDOS/Culto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mp4', ?, ?, ?, ?, ?, ?, ?, 'valid')`,
    );

    ins.run(
      userAId,
      'vid-1',
      '4K-Golden-Cross-Worship.mp4',
      5000000,
      '2026-12-01T10:00:00Z',
      3840,
      2160,
      30,
      '16:9',
      '4K',
      '4K',
      '4K',
      1,
      0,
      0,
      'Cross-Worship',
      '["Cross","Worship","Gold"]',
      'Assets / Telas de Culto e Abertura',
      'Golden Cross Worship',
      'Cross-Worship',
      'Principal',
      'Assets / Telas de Culto e Abertura',
      '["Gold"]',
      '[]',
      'EN / Universal',
    );
    ins.run(
      userAId,
      'vid-2',
      '1080p-Golden-Cross-Worship.mp4',
      2000000,
      '2026-12-02T10:00:00Z',
      1920,
      1080,
      30,
      '16:9',
      '1080P',
      '1080P',
      '1080P',
      0,
      1,
      0,
      'Cross-Worship',
      '["Cross","Worship","Gold"]',
      'Assets / Telas de Culto e Abertura',
      'Golden Cross Worship',
      'Cross-Worship',
      'Principal',
      'Assets / Telas de Culto e Abertura',
      '["Gold"]',
      '[]',
      'EN / Universal',
    );
    ins.run(
      userAId,
      'vid-3',
      'ULTRAWIDE-Brushstrokes-Bars-Orange-WORSHIPWIDE.mp4',
      4000000,
      '2026-12-03T10:00:00Z',
      2560,
      1080,
      45,
      '21:9',
      '1080P',
      'ULTRAWIDE',
      'ULTRAWIDE',
      0,
      0,
      1,
      'Brushstrokes-Bars',
      '["Brushstrokes","Bars","Orange"]',
      'Backgrounds / Loops Visuais',
      'Brushstrokes Bars Orange',
      'Brushstrokes-Bars',
      'Principal',
      'Backgrounds / Loops Visuais',
      '["Orange"]',
      '["Bars"]',
      'EN / Universal',
    );
    // Duplicate signature match with vid-1 (same name minus ' 4K' / ' 1080p' -> let's also add an exact duplicate)
    ins.run(
      userAId,
      'vid-1-dup',
      'Golden-Cross-Worship 4K.mp4',
      4500000,
      '2026-12-04T10:00:00Z',
      3840,
      2160,
      30,
      '16:9',
      '4K',
      '4K',
      '4K',
      1,
      0,
      0,
      'Cross-Worship',
      '["Cross","Worship"]',
      'Assets / Telas de Culto e Abertura',
      'Golden Cross Worship',
      'Cross-Worship',
      'Principal',
      'Assets / Telas de Culto e Abertura',
      '["Gold"]',
      '[]',
      'EN / Universal',
    );
    ins.run(
      userAId,
      'vid-1-dup2',
      'Golden-Cross-Worship 1080p.mp4',
      1500000,
      '2026-12-05T10:00:00Z',
      1920,
      1080,
      30,
      '16:9',
      '1080P',
      '1080P',
      '1080P',
      0,
      1,
      0,
      'Cross-Worship',
      '["Cross","Worship"]',
      'Assets / Telas de Culto e Abertura',
      'Golden Cross Worship',
      'Cross-Worship',
      'Principal',
      'Assets / Telas de Culto e Abertura',
      '["Gold"]',
      '[]',
      'EN / Universal',
    );

    // Populate video_pipeline_metadata for /api/pipeline/metadata & /summary
    db.prepare(
      `INSERT INTO video_pipeline_metadata (
         user_id, video_id, nome_arquivo, nome_principal, formato_resolucao,
         tags_extraidas, tags_classificadas, categoria_agrupamento, extensao, is_regex_valid
       ) VALUES (?, 'vid-3', 'ULTRAWIDE-Brushstrokes-Bars-Orange-WORSHIPWIDE.mp4', 'Brushstrokes-Bars', 'ULTRAWIDE', '["Brushstrokes"]', '{"visual":["Orange"]}', 'Backgrounds / Loops Visuais', 'mp4', 1)`,
    ).run(userAId);

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    jobOrchestrator.stop();
    eventBus.stop();
    await ioCoordinator.drain(3000);
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    closeDatabases();
    try {
      fs.rmSync(tmpDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {}

    if (realDbStatBefore) {
      assert.equal(fs.statSync(REAL_DB_PATH).mtimeMs, realDbStatBefore.mtimeMs);
    }
    if (realModelStatBefore) {
      assert.equal(fs.statSync(REAL_ML_MODEL_PATH).mtimeMs, realModelStatBefore.mtimeMs);
    }
  });

  describe('1. Public Health & Unauthenticated Auth Guard (401 AUTH_REQUIRED)', () => {
    it('serves /api/health and /api/health/deep publicly without auth', async () => {
      const h1 = await httpReq('/api/health');
      assert.equal(h1.status, 200);
      assert.equal(JSON.parse(h1.body).ok, true);

      const h2 = await httpReq('/api/health/deep');
      assert.equal(h2.status, 200);
      const deep = JSON.parse(h2.body);
      assert.equal(deep.db.ok, true);
      assert.equal(typeof deep.drive.ok, 'boolean');
    });

    it('rejects unauthenticated requests across all protected routes with 401 AUTH_REQUIRED', async () => {
      const protectedRoutes: Array<[string, string]> = [
        ['GET', '/api/drive/status'],
        ['GET', '/api/favorites'],
        ['GET', '/api/preferences'],
        ['GET', '/api/playlist'],
        ['GET', '/api/scan/status'],
        ['GET', '/api/stats'],
        ['GET', '/api/search?q=test'],
        ['GET', '/api/media/vid-1/stream'],
        ['GET', '/api/duplicates'],
        ['GET', '/api/timeline'],
        ['GET', '/api/videos'],
        ['GET', '/api/live/channel'],
        ['GET', '/api/pipeline/metadata'],
        ['GET', '/api/events'],
        ['GET', '/api/jobs/overview'],
        ['GET', '/api/ml-catalog/search?q=test'],
      ];

      for (const [method, route] of protectedRoutes) {
        const res = await httpReq(route, { method });
        assert.equal(res.status, 401, `${method} ${route} should be 401`);
        assert.equal(JSON.parse(res.body).code, 'AUTH_REQUIRED');
      }
    });
  });

  describe('2. Security Headers, CORS, CSRF & Rate Limiting', () => {
    it('sets security headers and enforces CORS allowlist', async () => {
      const trusted = await httpReq('/api/health', {
        headers: { origin: 'http://localhost:3000' },
      });
      assert.equal(trusted.headers['x-content-type-options'], 'nosniff');
      assert.equal(trusted.headers['x-frame-options'], 'SAMEORIGIN');
      assert.equal(trusted.headers['referrer-policy'], 'strict-origin-when-cross-origin');
      assert.equal(trusted.headers['access-control-allow-origin'], 'http://localhost:3000');
      assert.equal(trusted.headers['access-control-allow-credentials'], 'true');

      const untrusted = await httpReq('/api/health', {
        headers: { origin: 'https://evil.example' },
      });
      assert.equal(untrusted.headers['access-control-allow-origin'], undefined);

      const preflight = await httpReq('/api/videos', {
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
      });
      assert.equal(preflight.status, 204);
    });

    it('enforces csrfOriginCheck for Origin, Referer, sec-fetch-site, and dev vs prod missing Origin', async () => {
      const badOrigin = await httpReq('/api/preferences', {
        method: 'PUT',
        headers: {
          cookie: userACookie,
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ itemsPerPage: 20, density: 'normal' }),
      });
      assert.equal(badOrigin.status, 403);

      const badReferer = await httpReq('/api/preferences', {
        method: 'PUT',
        headers: {
          cookie: userACookie,
          referer: 'https://evil.example/attack',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ itemsPerPage: 20, density: 'normal' }),
      });
      assert.equal(badReferer.status, 403);

      const goodOrigin = await httpReq('/api/preferences', {
        method: 'PUT',
        headers: {
          cookie: userACookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ itemsPerPage: 40, density: 'compact' }),
      });
      assert.equal(goodOrigin.status, 200);

      // Missing Origin in production -> 403; with sec-fetch-site: same-origin -> 200
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const missingOriginProd = await httpReq('/api/preferences', {
          method: 'PUT',
          headers: { cookie: userACookie, 'content-type': 'application/json' },
          body: JSON.stringify({ itemsPerPage: 20, density: 'normal' }),
        });
        assert.equal(missingOriginProd.status, 403);

        const sameOriginProd = await httpReq('/api/preferences', {
          method: 'PUT',
          headers: {
            cookie: userACookie,
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ itemsPerPage: 20, density: 'normal' }),
        });
        assert.equal(sameOriginProd.status, 200);
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });

    it('enforces userRateLimit on POST /api/scan (6/min) with 429 + Retry-After', async () => {
      const statuses: number[] = [];
      let retryAfter: string | undefined;
      for (let i = 0; i < 7; i += 1) {
        const res = await httpReq('/api/scan', {
          method: 'POST',
          headers: { cookie: userRLCookie, 'content-type': 'application/json' },
          body: '{}',
        });
        statuses.push(res.status);
        if (res.status === 429) {
          retryAfter = String(res.headers['retry-after'] || '');
        }
      }
      assert.ok(statuses.slice(0, 6).every((s) => s === 400));
      assert.equal(statuses[6], 429);
      assert.ok(Number(retryAfter) >= 1);
    });
  });

  describe('3. Catalog, Search, Stats, Duplicates, Timeline, Favorites, Preferences & Playlist', () => {
    it('supports /api/videos filters, sort, groupBy, ETag 304, autocomplete & similar', async () => {
      const rAll = await httpReq('/api/videos?sort=size-desc', { headers: { cookie: userACookie } });
      assert.equal(rAll.status, 200);
      const etag = String(rAll.headers.etag || '');
      assert.ok(etag.startsWith('W/"v'));
      const dAll = JSON.parse(rAll.body);
      assert.equal(dAll.mode, 'grid');
      assert.equal(dAll.pagination.totalItems, 5);
      assert.equal(dAll.items[0].id, 'vid-1');

      // ETag 304 Not Modified
      const r304 = await httpReq('/api/videos?sort=size-desc', {
        headers: { cookie: userACookie, 'if-none-match': etag },
      });
      assert.equal(r304.status, 304);

      // Filters
      const rFiltered = await httpReq(
        '/api/videos?q=cruz&format=4K&aspectRatio=16:9&folderId=sub-1&tag=Worship&category=Assets%20%2F%20Telas%20de%20Culto%20e%20Abertura&family=Cross-Worship&subfamily=Principal&color=Gold&language=EN%20%2F%20Universal&status=valid',
        { headers: { cookie: userACookie } },
      );
      assert.equal(rFiltered.status, 200);
      const dFilt = JSON.parse(rFiltered.body);
      assert.ok(dFilt.items.some((v: any) => v.id === 'vid-1'));

      // groupBy=theme | folder | resolution
      for (const gb of ['theme', 'folder', 'resolution']) {
        const rg = await httpReq(`/api/videos?groupBy=${gb}`, { headers: { cookie: userACookie } });
        assert.equal(rg.status, 200);
        const dg = JSON.parse(rg.body);
        assert.equal(dg.mode, 'grouped');
        assert.ok(dg.groups.length >= 1);
      }

      // autocomplete & similar
      const ac = await httpReq('/api/videos/autocomplete?q=Brush', { headers: { cookie: userACookie } });
      assert.equal(ac.status, 200);
      assert.ok(JSON.parse(ac.body).suggestions.length >= 1);

      const simOk = await httpReq('/api/videos/vid-1/similar', { headers: { cookie: userACookie } });
      assert.equal(simOk.status, 200);
      assert.ok(JSON.parse(simOk.body).similar.length >= 1);

      const sim404 = await httpReq('/api/videos/does-not-exist/similar', { headers: { cookie: userACookie } });
      assert.equal(sim404.status, 404);
    });

    it('supports /api/search, /api/stats, /api/duplicates & /api/timeline', async () => {
      const sRes = await httpReq('/api/search?q=Brushstrokes&limit=10', { headers: { cookie: userACookie } });
      assert.equal(sRes.status, 200);
      assert.equal(JSON.parse(sRes.body).count, 1);

      const statsRes = await httpReq('/api/stats', { headers: { cookie: userACookie } });
      assert.equal(statsRes.status, 200);
      const stats = JSON.parse(statsRes.body);
      assert.equal(stats.total, 5);
      assert.ok(stats.pipelineFormats['4K'] >= 2);

      const dupRes = await httpReq('/api/duplicates', { headers: { cookie: userACookie } });
      assert.equal(dupRes.status, 200);
      const dups = JSON.parse(dupRes.body);
      assert.equal(dups.totalDuplicateGroups, 1);
      assert.equal(dups.groups[0].canonical.id, 'vid-1-dup');
      assert.equal(dups.groups[0].duplicates[0].id, 'vid-1-dup2');

      const tlRes = await httpReq('/api/timeline', { headers: { cookie: userACookie } });
      assert.equal(tlRes.status, 200);
      assert.ok(JSON.parse(tlRes.body).timeline.length >= 1);
    });

    it('supports /api/favorites, /api/preferences & /api/playlist + export', async () => {
      const putFav = await httpReq('/api/favorites', {
        method: 'PUT',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoIds: ['vid-1'] }),
      });
      assert.equal(putFav.status, 200);

      const impFav = await httpReq('/api/favorites/import', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoIds: ['vid-1', 'vid-3'] }),
      });
      assert.equal(impFav.status, 200);
      assert.equal(JSON.parse(impFav.body).imported, 1);

      const favFilt = await httpReq('/api/videos?favorites=true', { headers: { cookie: userACookie } });
      assert.equal(JSON.parse(favFilt.body).pagination.totalItems, 2);

      const getPref = await httpReq('/api/preferences', { headers: { cookie: userACookie } });
      assert.equal(getPref.status, 200);
      assert.equal(JSON.parse(getPref.body).itemsPerPage, 20);

      const putPl = await httpReq('/api/playlist', {
        method: 'PUT',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoIds: ['vid-1', 'vid-3'] }),
      });
      assert.equal(putPl.status, 200);

      const getPl = await httpReq('/api/playlist', { headers: { cookie: userACookie } });
      assert.equal(JSON.parse(getPl.body).videos.length, 2);

      const expPl = await httpReq('/api/playlist/export', {
        method: 'POST',
        headers: { cookie: userACookie },
      });
      assert.equal(expPl.status, 200);
      assert.match(String(expPl.headers['content-type']), /mpegURL/i);
      assert.ok(expPl.body.startsWith('#EXTM3U\n'));
      assert.ok(expPl.body.includes('vid-1'));
    });
  });

  describe('4. Live Channels, SSE /api/events, Pipeline, Jobs, ML Catalog, Drive, Scan & Media', () => {
    it('supports /api/live lifecycle, HMAC validation, SSE push, revocation & 428 Drive auth', async () => {
      const chRes = await httpReq('/api/live/channel', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(chRes.status, 200);
      const { channel, key } = JSON.parse(chRes.body) as { channel: string; key: string };

      // Connect public SSE /api/live/:channel/events?k=...
      let sseChunk = '';
      const sseReq = await new Promise<http.ClientRequest>((resolve, reject) => {
        const req = http.get(`${baseUrl}/api/live/${channel}/events?k=${encodeURIComponent(key)}`, (res) => {
          assert.equal(res.statusCode, 200);
          res.on('data', (d) => {
            sseChunk += d.toString('utf8');
            if (sseChunk.includes('event: connected')) resolve(req);
          });
        });
        req.on('error', reject);
      });

      // Push state -> triggers SSE live:state
      const statePush = await httpReq(`/api/live/${channel}/state`, {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoId: 'vid-1', isPlaying: true, currentTime: 12 }),
      });
      assert.equal(statePush.status, 200);
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(sseChunk.includes('event: live:state'));
      sseReq.destroy();

      // Public GET state with valid key vs invalid key
      const validGet = await httpReq(`/api/live/${channel}?k=${encodeURIComponent(key)}`);
      assert.equal(validGet.status, 200);
      assert.equal(JSON.parse(validGet.body).videoId, 'vid-1');

      const badGet = await httpReq(`/api/live/${channel}?k=wrong-key`);
      assert.equal(badGet.status, 403);

      // Public GET /media with valid key reaches DriveAuth (428)
      const mediaValid = await httpReq(`/api/live/${channel}/media?k=${encodeURIComponent(key)}`);
      assert.equal(mediaValid.status, 428);

      // Revoke channel -> subsequent GET returns 403
      const revoke = await httpReq(`/api/live/${channel}/revoke`, {
        method: 'POST',
        headers: { cookie: userACookie },
      });
      assert.equal(revoke.status, 200);
      const postRevoke = await httpReq(`/api/live/${channel}?k=${encodeURIComponent(key)}`);
      assert.equal(postRevoke.status, 403);
    });

    it('serves /api/events SSE connected payload and cleans up on close', async () => {
      const beforeConns = eventBus.getStats().userConnections;
      const chunk = await new Promise<string>((resolve, reject) => {
        const req = http.get(`${baseUrl}/api/events`, { headers: { cookie: userACookie } }, (res) => {
          assert.equal(res.statusCode, 200);
          res.once('data', (d) => {
            const txt = d.toString('utf8');
            req.destroy();
            resolve(txt);
          });
        });
        req.on('error', reject);
      });
      assert.match(chunk, /event: connected/);
      assert.ok(chunk.includes(userAId));
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(eventBus.getStats().userConnections, beforeConns);
    });

    it('supports /api/pipeline/* and /api/jobs/* endpoints', async () => {
      const meta = await httpReq('/api/pipeline/metadata?limit=10', { headers: { cookie: userACookie } });
      assert.equal(meta.status, 200);
      assert.equal(JSON.parse(meta.body).total, 1);

      const summary = await httpReq('/api/pipeline/summary', { headers: { cookie: userACookie } });
      assert.equal(summary.status, 200);
      assert.equal(JSON.parse(summary.body).totalProcessed, 1);

      const analyze = await httpReq('/api/pipeline/analyze', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ filename: '4K-Pascoa-Luz-WORSHIPWIDE.mp4' }),
      });
      assert.equal(analyze.status, 200);
      assert.equal(JSON.parse(analyze.body).isRegexValid, true);

      const procFiles = await httpReq('/api/pipeline/process', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ files: ['1080p-Neon-Cross.mp4'] }),
      });
      assert.equal(procFiles.status, 200);
      assert.equal(JSON.parse(procFiles.body).processedCount, 1);

      const sched = await httpReq('/api/pipeline/scheduler', { headers: { cookie: userACookie } });
      assert.equal(sched.status, 200);

      // Jobs pool control & trigger/cancel
      const pause = await httpReq('/api/jobs/pools/cpu/pause', { method: 'POST', headers: { cookie: userACookie } });
      assert.equal(pause.status, 200);
      assert.equal(JSON.parse(pause.body).paused, true);

      const badTrigger = await httpReq('/api/jobs/unknown-type/trigger', {
        method: 'POST',
        headers: { cookie: userACookie },
      });
      assert.equal(badTrigger.status, 400);

      const trig = await httpReq('/api/jobs/semantic-classify/trigger', {
        method: 'POST',
        headers: { cookie: userACookie },
      });
      assert.equal(trig.status, 202);
      const jobId = JSON.parse(trig.body).job.id;

      const cancel = await httpReq(`/api/jobs/${jobId}/cancel`, {
        method: 'POST',
        headers: { cookie: userACookie },
      });
      assert.equal(cancel.status, 200);
      assert.equal(JSON.parse(cancel.body).cancelled, true);

      const resume = await httpReq('/api/jobs/pools/cpu/resume', { method: 'POST', headers: { cookie: userACookie } });
      assert.equal(resume.status, 200);

      const overview = await httpReq('/api/jobs/overview', { headers: { cookie: userACookie } });
      assert.equal(overview.status, 200);
      assert.ok(JSON.parse(overview.body).pools.cpu);
    });

    it('supports /api/ml-catalog/search, /feedback (isolated tmpDataDir), and /audit', async () => {
      const search = await httpReq('/api/ml-catalog/search?q=dourado&limit=5', {
        headers: { cookie: userACookie },
      });
      assert.equal(search.status, 200);
      assert.ok(JSON.parse(search.body).total > 0);

      const fbBad = await httpReq('/api/ml-catalog/feedback', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Test', functional_category: 'Invalid' }),
      });
      assert.equal(fbBad.status, 400);

      const fbOk = await httpReq('/api/ml-catalog/feedback', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: '4K-Golden-Cross-Worship.mp4',
          functional_category: 'Assets / Telas de Culto e Abertura',
        }),
      });
      assert.equal(fbOk.status, 200);
      assert.equal(JSON.parse(fbOk.body).updated, true);

      const audit = await httpReq('/api/ml-catalog/audit', { headers: { cookie: userACookie } });
      assert.equal(audit.status, 200);
      assert.ok(JSON.parse(audit.body).total_videos > 0);
    });

    it('handles /api/drive/*, /api/scan/*, and /api/media/* validation & 428/404 responses', async () => {
      const dStatus = await httpReq('/api/drive/status', { headers: { cookie: userACookie } });
      assert.equal(dStatus.status, 200);
      assert.equal(JSON.parse(dStatus.body).needsReconnect, true);

      const dFolders = await httpReq('/api/drive/folders?q=FUNDOS', { headers: { cookie: userACookie } });
      assert.equal(dFolders.status, 428);
      assert.equal(JSON.parse(dFolders.body).code, 'DRIVE_RECONNECT_REQUIRED');

      const dDisc = await httpReq('/api/drive/disconnect', { method: 'POST', headers: { cookie: userACookie } });
      assert.equal(dDisc.status, 200);

      const scanBad = await httpReq('/api/scan', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(scanBad.status, 400);

      const scanNoDrive = await httpReq('/api/scan', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ rootFolderId: 'root-1' }),
      });
      assert.equal(scanNoDrive.status, 428);

      const scanStatus = await httpReq('/api/scan/status', { headers: { cookie: userACookie } });
      assert.equal(scanStatus.status, 200);

      const scanCancel = await httpReq('/api/scan/cancel', { method: 'POST', headers: { cookie: userACookie } });
      assert.equal(scanCancel.status, 200);

      const m404 = await httpReq('/api/media/nonexistent-id/stream', { headers: { cookie: userACookie } });
      assert.equal(m404.status, 404);

      const m428 = await httpReq('/api/media/vid-1/stream', { headers: { cookie: userACookie } });
      assert.equal(m428.status, 428);
      assert.equal(JSON.parse(m428.body).code, 'DRIVE_RECONNECT_REQUIRED');
    });
  });
});
