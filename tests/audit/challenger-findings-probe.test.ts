import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// ---------------------------------------------------------------------------
// CRITICAL SAFETY: Isolate DATA_DIR BEFORE dynamically importing backend modules
// ---------------------------------------------------------------------------
const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');
const REAL_DB_PATH = path.join(PROJECT_ROOT, 'data', 'gallery.db');
const REAL_CATALOG_JSON_PATH = path.join(PROJECT_ROOT, 'videos_catalog.json');
const REAL_ML_MODEL_PATH = path.join(PROJECT_ROOT, 'data', 'ml', 'catalog_model.json');
const REAL_ML_AUDIT_PATH = path.join(PROJECT_ROOT, 'data', 'ml', 'audit_report.json');

const realDbStatBefore = fs.existsSync(REAL_DB_PATH) ? fs.statSync(REAL_DB_PATH) : null;
const realCatalogStatBefore = fs.existsSync(REAL_CATALOG_JSON_PATH)
  ? fs.statSync(REAL_CATALOG_JSON_PATH)
  : null;
const realModelStatBefore = fs.existsSync(REAL_ML_MODEL_PATH) ? fs.statSync(REAL_ML_MODEL_PATH) : null;

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galeria-challenger-probe-'));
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
process.env.BETTER_AUTH_SECRET = 'challenger-probe-secret-32-chars-min!!';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.APP_URL = 'http://localhost:3000';
delete process.env.LIVE_CHANNEL_SECRET;

// Dynamic imports after DATA_DIR isolation
const pathsMod = await import('../../backend/config/paths.js');
const dbMod = await import('../../backend/database/db.js');
const ioMod = await import('../../backend/database/ioCoordinator.js');
const authMod = await import('../../backend/auth/auth.js');
const appMod = await import('../../backend/app.js');
const eventBusMod = await import('../../backend/runtime/eventBus.js');
const resourceGuardMod = await import('../../backend/runtime/resourceGuard.js');
const jobOrchestratorMod = await import('../../backend/runtime/jobOrchestrator.js');

const { DATA_DIR } = pathsMod;
const { db, closeDatabases, migrate } = dbMod;
const { ioCoordinator } = ioMod;
const { auth, initAuthMigrations, reconcileLegacyUser } = authMod;
const app = appMod.default;
const { eventBus } = eventBusMod;
const { resourceGuard } = resourceGuardMod;
const { jobOrchestrator } = jobOrchestratorMod;

let server: http.Server;
let baseUrl = '';
let userAId = '';
let userACookie = '';
let userBId = '';
let userBCookie = '';

const VIDEO_A_ID = '1F2C_esxbJAy9cSFSQS9qP_RUvhbHE0SE';
const VIDEO_A_NAME = 'ULTRAWIDE-Brushstrokes-Bars-Orange-WORSHIPWIDE.mp4';
const VIDEO_INJECT_ID = 'vid-inject-m3u8';

async function createAuthedUser(email: string, name: string): Promise<{ userId: string; cookie: string }> {
  const ctx = await auth.$context;
  const created = await ctx.internalAdapter.createUser({
    email,
    name,
    emailVerified: true,
  });
  reconcileLegacyUser(created.id);
  const session = await ctx.internalAdapter.createSession(created.id);
  const sig = crypto.createHmac('sha256', ctx.secret).update(session.token).digest('base64');
  const cookieVal = encodeURIComponent(`${session.token}.${sig}`);
  const cookie = `${ctx.authCookies.sessionToken.name}=${cookieVal}`;
  return { userId: created.id, cookie };
}

async function httpReq(
  pathname: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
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
    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

describe('Phase 3 Empirical Challenger Probes', () => {
  before(async () => {
    assert.equal(path.resolve(DATA_DIR), path.resolve(tmpDataDir), 'DATA_DIR must be isolated to tmpdir');

    migrate();
    await initAuthMigrations();

    const userA = await createAuthedUser('user-a@probe.local', 'User A');
    userAId = userA.userId;
    userACookie = userA.cookie;

    const userB = await createAuthedUser('user-b@probe.local', 'User B');
    userBId = userB.userId;
    userBCookie = userB.cookie;

    // Seed User A's videos (User B intentionally has 0 videos)
    const insVideo = db.prepare(
      `INSERT INTO videos (
         user_id, id, name, mime_type, size_bytes, width, height, duration_seconds,
         web_content_link, format_key, formato_resolucao, media_status
       ) VALUES (?, ?, ?, 'video/mp4', 1024000, 2560, 1080, 30, ?, 'ULTRAWIDE', 'ULTRAWIDE', 'valid')`,
    );
    insVideo.run(
      userAId,
      VIDEO_A_ID,
      VIDEO_A_NAME,
      'https://drive.google.com/uc?id=1F2C_esxbJAy9cSFSQS9qP_RUvhbHE0SE&export=download',
    );
    insVideo.run(
      userAId,
      VIDEO_INJECT_ID,
      'Clean-Title.mp4',
      'https://drive.google.com/uc?id=vid-inject-m3u8\n#EXTINF:0,evil\nhttps://evil.example/payload.mp4',
    );

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
    console.log(`[SETUP] Isolated DATA_DIR=${tmpDataDir}, server=${baseUrl}`);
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
    console.log(`[TEARDOWN] db.open after closeDatabases=${db.open}`);
    try {
      fs.rmSync(tmpDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
    } catch (err: any) {
      console.log(`[TEARDOWN] rmSync warning: ${err?.code || err?.message}`);
    }

    // Verify real data files were never modified
    if (realDbStatBefore) {
      const afterStat = fs.statSync(REAL_DB_PATH);
      assert.equal(afterStat.mtimeMs, realDbStatBefore.mtimeMs, 'Real gallery.db mtime must be untouched');
      assert.equal(afterStat.size, realDbStatBefore.size, 'Real gallery.db size must be untouched');
    }
    if (realCatalogStatBefore) {
      const afterStat = fs.statSync(REAL_CATALOG_JSON_PATH);
      assert.equal(afterStat.mtimeMs, realCatalogStatBefore.mtimeMs, 'Real videos_catalog.json mtime untouched');
    }
    if (realModelStatBefore) {
      const afterStat = fs.statSync(REAL_ML_MODEL_PATH);
      assert.equal(afterStat.mtimeMs, realModelStatBefore.mtimeMs, 'Real catalog_model.json mtime untouched');
    }
  });

  // -------------------------------------------------------------------------
  // Probe 2: Live Channel Security & URL Malformation
  // -------------------------------------------------------------------------
  describe('Probe 2: Live Channel Security & URL Malformation (live.ts & LiveView.tsx:136)', () => {
    it('2a. confirms key_version=0 bypasses HMAC auth on GET /api/live/:channel, /events, and /media without ?k=', async () => {
      const legacyChannel = 'legacy-zero-chan';
      db.prepare(
        `INSERT INTO live_channels (channel, user_id, video_id, key_version, is_revoked)
         VALUES (?, ?, ?, 0, 0)`,
      ).run(legacyChannel, userAId, VIDEO_A_ID);

      const stateRes = await httpReq(`/api/live/${legacyChannel}`);
      console.log(`[PROBE 2a] GET /api/live/${legacyChannel} (no ?k=): status=${stateRes.status} body=${stateRes.body}`);
      assert.equal(stateRes.status, 200);
      const stateJson = JSON.parse(stateRes.body);
      assert.equal(stateJson.tokenValid, true);
      assert.equal(stateJson.videoId, VIDEO_A_ID);

      // SSE /events without ?k=
      const sseFirstChunk = await new Promise<{ status: number; chunk: string }>((resolve, reject) => {
        const req = http.get(`${baseUrl}/api/live/${legacyChannel}/events`, (res) => {
          res.once('data', (d) => {
            const chunk = d.toString('utf8');
            req.destroy();
            resolve({ status: res.statusCode ?? 0, chunk });
          });
        });
        req.on('error', reject);
      });
      console.log(`[PROBE 2a] GET /api/live/${legacyChannel}/events (no ?k=): status=${sseFirstChunk.status} chunk=${JSON.stringify(sseFirstChunk.chunk)}`);
      assert.equal(sseFirstChunk.status, 200);
      assert.match(sseFirstChunk.chunk, /event: connected/);

      // /media without ?k= passes verifyChannelKey (hits Drive auth 428 instead of 403)
      const mediaRes = await httpReq(`/api/live/${legacyChannel}/media`);
      console.log(`[PROBE 2a] GET /api/live/${legacyChannel}/media (no ?k=): status=${mediaRes.status} body=${mediaRes.body}`);
      assert.notEqual(mediaRes.status, 403, 'verifyChannelKey returned true for key_version=0');
      assert.equal(mediaRes.status, 428);
    });

    it('2b. confirms POST /api/live/:channel/state creates predictable slug without POST /api/live/channel', async () => {
      const slug = 'predictable-obs-slug';
      const res = await httpReq(`/api/live/${slug}/state`, {
        method: 'POST',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ videoId: VIDEO_A_ID, isPlaying: true }),
      });
      console.log(`[PROBE 2b] POST /api/live/${slug}/state: status=${res.status} body=${res.body}`);
      assert.equal(res.status, 200);

      const row = db.prepare('SELECT channel, user_id, key_version FROM live_channels WHERE channel = ?').get(slug) as any;
      assert.ok(row, 'Predictable slug row inserted into live_channels');
      assert.equal(row.user_id, userAId);
      assert.equal(row.key_version, 1);
    });

    it('2c. confirms LiveView.tsx:136 URL pattern (?k=<validKey>?v=<videoId>) fails with HTTP 403', async () => {
      const createRes = await httpReq('/api/live/channel', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(createRes.status, 200);
      const { channel, key } = JSON.parse(createRes.body) as { channel: string; key: string };

      const pushRes = await httpReq(`/api/live/${channel}/state`, {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoId: VIDEO_A_ID, isPlaying: true }),
      });
      assert.equal(pushRes.status, 200);

      const getRes = await httpReq(`/api/live/${channel}?k=${encodeURIComponent(key)}`);
      assert.equal(getRes.status, 200);
      const state = JSON.parse(getRes.body) as { mediaUrl: string; videoId: string };
      assert.equal(state.mediaUrl, `/api/live/${channel}/media?k=${encodeURIComponent(key)}`);

      // Exact pattern produced by frontend/pages/LiveView.tsx:136:
      const malformedMediaUrl = `${state.mediaUrl}?v=${state.videoId}`;
      const malformedRes = await httpReq(malformedMediaUrl);
      console.log(`[PROBE 2c] GET ${malformedMediaUrl}: status=${malformedRes.status} body=${malformedRes.body}`);
      assert.equal(malformedRes.status, 403);

      // Control check: proper &v= passes verifyChannelKey (hits 428 Drive reconnect instead of 403)
      const validMediaUrl = `${state.mediaUrl}&v=${state.videoId}`;
      const validRes = await httpReq(validMediaUrl);
      console.log(`[PROBE 2c] GET ${validMediaUrl} (control): status=${validRes.status}`);
      assert.equal(validRes.status, 428);
    });

    it('2d. confirms revoking channel leaves active SSE stream open indefinitely', async () => {
      const createRes = await httpReq('/api/live/channel', {
        method: 'POST',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(createRes.status, 200);
      const { channel, key } = JSON.parse(createRes.body) as { channel: string; key: string };

      let sseEnded = false;
      const chunks: string[] = [];

      const sseReq = await new Promise<http.ClientRequest>((resolve, reject) => {
        const req = http.get(`${baseUrl}/api/live/${channel}/events?k=${encodeURIComponent(key)}`, (res) => {
          assert.equal(res.statusCode, 200);
          res.on('end', () => {
            sseEnded = true;
          });
          res.on('data', (d) => {
            chunks.push(d.toString('utf8'));
            if (chunks.join('').includes('event: connected')) {
              resolve(req);
            }
          });
        });
        req.on('error', reject);
      });

      const statsBefore = eventBus.getStats();
      const revokeRes = await httpReq(`/api/live/${channel}/revoke`, {
        method: 'POST',
        headers: { cookie: userACookie },
      });
      assert.equal(revokeRes.status, 200);

      await new Promise((r) => setTimeout(r, 150));
      const statsAfter = eventBus.getStats();
      console.log(
        `[PROBE 2d] After revoke: sseEnded=${sseEnded}, liveConnectionsBefore=${statsBefore.liveConnections}, liveConnectionsAfter=${statsAfter.liveConnections}`,
      );
      assert.equal(sseEnded, false, 'Active SSE connection remained open after channel revocation');
      assert.ok(statsAfter.liveConnections >= 1, 'eventBus still retains live connection');

      // New SSE connection after revoke IS rejected with 403
      const postRevokeRes = await httpReq(`/api/live/${channel}/events?k=${encodeURIComponent(key)}`);
      assert.equal(postRevokeRes.status, 403);

      sseReq.destroy();
      await new Promise((r) => setTimeout(r, 30));
    });
  });

  // -------------------------------------------------------------------------
  // Probe 3: ML Catalog Cross-Tenant Leak & Poisoning DoS
  // -------------------------------------------------------------------------
  describe('Probe 3: ML Catalog Cross-Tenant Leak & Poisoning DoS (mlCatalog.ts & catalogStore.ts)', () => {
    it('3a. confirms User B (0 videos) reads User A catalog records via GET /api/ml-catalog/search & /audit', async () => {
      const userBVideosCount = (
        db.prepare('SELECT COUNT(*) AS c FROM videos WHERE user_id = ?').get(userBId) as { c: number }
      ).c;
      assert.equal(userBVideosCount, 0);

      const searchRes = await httpReq('/api/ml-catalog/search?q=Brushstrokes', {
        headers: { cookie: userBCookie },
      });
      assert.equal(searchRes.status, 200);
      const searchJson = JSON.parse(searchRes.body);
      console.log(
        `[PROBE 3a] User B GET /api/ml-catalog/search?q=Brushstrokes: status=${searchRes.status}, total=${searchJson.total}, itemsLen=${searchJson.items?.length}`,
      );
      assert.ok(Array.isArray(searchJson.items) && searchJson.items.length > 0, 'Returned global videos_catalog.json items to User B');
      const leaked = searchJson.items.find((r: any) => r.id === VIDEO_A_ID);
      assert.ok(leaked, `User A video ${VIDEO_A_ID} leaked to User B`);

      const auditRes = await httpReq('/api/ml-catalog/audit', {
        headers: { cookie: userBCookie },
      });
      console.log(`[PROBE 3a] User B GET /api/ml-catalog/audit: status=${auditRes.status}`);
      assert.equal(auditRes.status, 200);
      const auditJson = JSON.parse(auditRes.body);
      assert.ok(auditJson.total_videos > 0);
    });

    it('3b. probes format contract mismatch: ULTRAWIDE matches case-insensitively, but SUPER_ULTRAWIDE/TRIPLE_ULTRAWIDE/1080P/4K return 0', async () => {
      const ultrawideUpper = JSON.parse(
        (await httpReq('/api/ml-catalog/search?format=ULTRAWIDE', { headers: { cookie: userACookie } })).body,
      );
      const ultrawideTitle = JSON.parse(
        (await httpReq('/api/ml-catalog/search?format=Ultrawide', { headers: { cookie: userACookie } })).body,
      );
      const superUpper = JSON.parse(
        (await httpReq('/api/ml-catalog/search?format=SUPER_ULTRAWIDE', { headers: { cookie: userACookie } })).body,
      );
      const superTitle = JSON.parse(
        (await httpReq('/api/ml-catalog/search?format=Super%20Ultrawide', { headers: { cookie: userACookie } })).body,
      );
      const key1080 = JSON.parse(
        (await httpReq('/api/ml-catalog/search?format=1080P', { headers: { cookie: userACookie } })).body,
      );
      const normal169 = JSON.parse(
        (await httpReq('/api/ml-catalog/search?format=Normal%2016%3A9', { headers: { cookie: userACookie } })).body,
      );

      console.log(
        `[PROBE 3b] ULTRAWIDE=${ultrawideUpper.total} vs Ultrawide=${ultrawideTitle.total}; SUPER_ULTRAWIDE=${superUpper.total} vs 'Super Ultrawide'=${superTitle.total}; 1080P=${key1080.total} vs 'Normal 16:9'=${normal169.total}`,
      );
      // ULTRAWIDE accidentally matches via .toLowerCase(), while FormatKey constants with underscores/resolutions fail:
      assert.equal(ultrawideUpper.total, ultrawideTitle.total);
      assert.equal(superUpper.total, 0);
      assert.ok(superTitle.total > 0);
      assert.equal(key1080.total, 0);
      assert.ok(normal169.total > 0);
    });

    it('3c. confirms POST /api/ml-catalog/feedback with colors:[123] poisons search into 500 TypeError', async () => {
      const fbRes = await httpReq('/api/ml-catalog/feedback', {
        method: 'POST',
        headers: {
          cookie: userBCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: VIDEO_A_NAME,
          colors: [123],
        }),
      });
      console.log(`[PROBE 3c] POST /api/ml-catalog/feedback (colors:[123]): status=${fbRes.status} body=${fbRes.body}`);
      assert.equal(fbRes.status, 200);
      assert.equal(JSON.parse(fbRes.body).updated, true);

      const poisonedSearch = await httpReq('/api/ml-catalog/search?color=orange', {
        headers: { cookie: userACookie },
      });
      console.log(
        `[PROBE 3c] Subsequent User A GET /api/ml-catalog/search?color=orange: status=${poisonedSearch.status} contentType=${poisonedSearch.headers['content-type']}`,
      );
      assert.equal(poisonedSearch.status, 500);
      assert.match(poisonedSearch.body, /input\.normalize is not a function/);
    });
  });

  // -------------------------------------------------------------------------
  // Probe 4: Input Validation & Injection Probes
  // -------------------------------------------------------------------------
  describe('Probe 4: Input Validation & Injection Probes', () => {
    it('4a. disproves 500 on /api/videos?page=abc|limit=abc (returns 200 fallback via NaN||1), while confirming 500 datatype mismatch on /search?limit=foo and /pipeline/metadata?limit=xyz', async () => {
      const rVideosPage = await httpReq('/api/videos?page=abc', { headers: { cookie: userACookie } });
      const rVideosLimit = await httpReq('/api/videos?limit=abc', { headers: { cookie: userACookie } });
      const rSearch = await httpReq('/api/search?q=Brushstrokes&limit=foo', { headers: { cookie: userACookie } });
      const rMeta = await httpReq('/api/pipeline/metadata?limit=xyz', { headers: { cookie: userACookie } });

      const videosPageJson = JSON.parse(rVideosPage.body);
      const videosLimitJson = JSON.parse(rVideosLimit.body);
      console.log(
        `[PROBE 4a] /api/videos?page=abc -> ${rVideosPage.status} (page=${videosPageJson.pagination?.page}); /api/videos?limit=abc -> ${rVideosLimit.status} (limit=${videosLimitJson.pagination?.limit}); /api/search?limit=foo -> ${rSearch.status}; /api/pipeline/metadata?limit=xyz -> ${rMeta.status}`,
      );
      // videos.ts converts "abc"->NaN before catalogService.ts does `Number(input.page || 1)`, where `NaN || 1 === 1`
      assert.equal(rVideosPage.status, 200);
      assert.equal(videosPageJson.pagination?.page, 1);
      assert.equal(rVideosLimit.status, 200);
      assert.equal(videosLimitJson.pagination?.limit, 20);
      // search.ts & pipeline.ts do `Number(req.query.limit || 20)` so `"foo" || 20 === "foo"` -> NaN -> SQLite 500
      assert.equal(rSearch.status, 500);
      assert.match(rSearch.body, /datatype mismatch/i);
      assert.equal(rMeta.status, 500);
      assert.match(rMeta.body, /datatype mismatch/i);
    });

    it('4b. confirms PUT /api/favorites splits string "abc" into 3 char rows and crashes 500 on {}', async () => {
      const strRes = await httpReq('/api/favorites', {
        method: 'PUT',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoIds: 'abc' }),
      });
      console.log(`[PROBE 4b] PUT /api/favorites {videoIds:"abc"}: status=${strRes.status} body=${strRes.body}`);
      assert.equal(strRes.status, 200);

      const getFavs = await httpReq('/api/favorites', { headers: { cookie: userACookie } });
      const favIds = JSON.parse(getFavs.body).videoIds as string[];
      console.log(`[PROBE 4b] GET /api/favorites after "abc": ${JSON.stringify(favIds)}`);
      assert.deepEqual(favIds.sort(), ['a', 'b', 'c']);

      const objRes = await httpReq('/api/favorites', {
        method: 'PUT',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoIds: {} }),
      });
      console.log(`[PROBE 4b] PUT /api/favorites {videoIds:{}}: status=${objRes.status}`);
      assert.equal(objRes.status, 500);
      assert.match(objRes.body, /TypeError/);
    });

    it('4c. confirms POST /api/playlist/export allows newline M3U8 directive injection via web_content_link', async () => {
      const putRes = await httpReq('/api/playlist', {
        method: 'PUT',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        body: JSON.stringify({ videoIds: [VIDEO_INJECT_ID] }),
      });
      assert.equal(putRes.status, 200);

      const expRes = await httpReq('/api/playlist/export', {
        method: 'POST',
        headers: { cookie: userACookie },
      });
      console.log(`[PROBE 4c] POST /api/playlist/export status=${expRes.status} body=\n${expRes.body}`);
      assert.equal(expRes.status, 200);
      assert.match(String(expRes.headers['content-type']), /application\/x-mpegURL/i);
      assert.ok(
        expRes.body.includes('\n#EXTINF:0,evil\nhttps://evil.example/payload.mp4'),
        'Injected #EXTINF directive present in exported M3U8',
      );
    });

    it('4d. confirms drive.ts:34 single-quote escaping breaks out on trailing backslash', async () => {
      const ctx = await auth.$context;
      await ctx.internalAdapter.linkAccount({
        userId: userAId,
        providerId: 'google',
        accountId: 'google-probe-acc',
        accessToken: 'dummy-probe-token',
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
        scope: 'openid email profile https://www.googleapis.com/auth/drive.readonly',
      });

      const originalFetch = globalThis.fetch;
      let capturedDriveUrl = '';
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input.toString();
        if (urlStr.startsWith('https://www.googleapis.com/drive/v3/files')) {
          capturedDriveUrl = urlStr;
          return new Response(JSON.stringify({ files: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      try {
        const payload = "foo\\' or trashed = true or '";
        const res = await httpReq(`/api/drive/folders?q=${encodeURIComponent(payload)}`, {
          headers: { cookie: userACookie },
        });
        assert.equal(res.status, 200);
        const driveQ = new URL(capturedDriveUrl).searchParams.get('q') || '';
        console.log(`[PROBE 4d] Drive query sent: ${driveQ}`);
        assert.ok(
          driveQ.includes("name contains 'foo\\\\' or trashed = true or \\''"),
          'Backslash escaped quote leaves unquoted operator injection in Drive q=',
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  // -------------------------------------------------------------------------
  // Probe 6: Production Env / Error Handler Probe
  // -------------------------------------------------------------------------
  describe('Probe 6: Error Handler Probe (app.ts)', () => {
    it('6. confirms malformed JSON body returns text/html with stack trace instead of JSON', async () => {
      const res = await httpReq('/api/pipeline/analyze', {
        method: 'POST',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        body: '{bad',
      });
      console.log(
        `[PROBE 6] POST /api/pipeline/analyze "{bad": status=${res.status} content-type=${res.headers['content-type']}`,
      );
      assert.equal(res.status, 400);
      assert.match(String(res.headers['content-type']), /text\/html/i);
      assert.match(res.body, /SyntaxError/);
    });
  });

  // -------------------------------------------------------------------------
  // Probe 1: Rate Limit X-Forwarded-For Bypass
  // -------------------------------------------------------------------------
  describe('Probe 1: Rate Limit X-Forwarded-For Bypass (rateLimit.ts:71-77)', () => {
    it('1a. confirms ipAuthRateLimit (60/min) is enforced on bare socket IP and bypassed via rotating X-Forwarded-For', async () => {
      const bareStatuses: number[] = [];
      for (let i = 0; i < 61; i++) {
        const res = await httpReq('/api/auth/get-session');
        bareStatuses.push(res.status);
      }
      assert.ok(bareStatuses.slice(0, 60).every((s) => s !== 429), 'First 60 requests allowed');
      assert.equal(bareStatuses[60], 429, '61st request from same IP blocked with 429');

      const spoofedStatuses: number[] = [];
      for (let i = 0; i < 65; i++) {
        const res = await httpReq('/api/auth/get-session', {
          headers: { 'x-forwarded-for': `198.51.100.${i + 1}, 127.0.0.1` },
        });
        spoofedStatuses.push(res.status);
      }
      console.log(
        `[PROBE 1a] ipAuthRateLimit: 61st bare=${bareStatuses[60]}; 65 spoofed XFF maxStatus=${Math.max(...spoofedStatuses)} (429 count=${spoofedStatuses.filter((s) => s === 429).length})`,
      );
      assert.ok(spoofedStatuses.every((s) => s !== 429), 'Rotating X-Forwarded-For completely bypassed 60/min limit');
    });

    it('1b. confirms ipPublicRateLimit (300/min) is enforced on bare socket IP and bypassed via rotating X-Forwarded-For', async () => {
      const bareStatuses: number[] = [];
      let hit429At = -1;
      for (let i = 0; i < 305; i++) {
        const res = await httpReq('/api/live/nonexistent-rate-probe');
        bareStatuses.push(res.status);
        if (res.status === 429) {
          hit429At = i + 1;
          break;
        }
      }
      assert.ok(hit429At > 250 && hit429At <= 301, `Expected 429 within 300-req window (got 429 at req #${hit429At})`);

      const spoofedStatuses: number[] = [];
      for (let i = 0; i < 50; i++) {
        const res = await httpReq('/api/live/nonexistent-rate-probe', {
          headers: { 'x-forwarded-for': `203.0.113.${i + 1}, 127.0.0.1` },
        });
        spoofedStatuses.push(res.status);
      }
      console.log(
        `[PROBE 1b] ipPublicRateLimit: bare hit 429 at req #${hit429At}; 50 spoofed XFF statuses=${new Set(spoofedStatuses).size === 1 ? spoofedStatuses[0] : 'mixed'} (429 count=${spoofedStatuses.filter((s) => s === 429).length})`,
      );
      assert.ok(spoofedStatuses.every((s) => s === 404), 'Rotating X-Forwarded-For completely bypassed 300/min limit');
    });
  });

  // -------------------------------------------------------------------------
  // Probe 5: Runtime Deadlock / Infinite Loop Probes
  // -------------------------------------------------------------------------
  describe('Probe 5: Runtime Deadlock & Infinite Loop Probes', () => {
    it('5a. confirms resourceGuard.getWalSizeMB() returns 0 when DATA_DIR is unset (.data vs data mismatch)', () => {
      const cleanEnv = { ...process.env };
      delete cleanEnv.DATA_DIR;

      const script = `
        import fs from 'node:fs';
        import { DB_WAL_PATH } from './backend/config/paths.js';
        import { resourceGuard } from './backend/runtime/resourceGuard.js';
        const walExists = fs.existsSync(DB_WAL_PATH);
        const walBytes = walExists ? fs.statSync(DB_WAL_PATH).size : 0;
        const guardWalMB = resourceGuard.getWalSizeMB();
        console.log(JSON.stringify({ DB_WAL_PATH, walExists, walBytes, guardWalMB }));
      `;
      const out = spawnSync('npx', ['tsx', '--input-type=module', '-'], {
        cwd: PROJECT_ROOT,
        env: cleanEnv,
        input: script,
        encoding: 'utf8',
        shell: process.platform === 'win32',
      });
      assert.equal(out.status, 0, `Child failed: ${out.stderr}`);
      const parsed = JSON.parse(out.stdout.trim().split('\n').pop()!);
      console.log(`[PROBE 5a] Unset DATA_DIR check: ${JSON.stringify(parsed)}`);
      assert.equal(parsed.walExists, true);
      assert.ok(parsed.walBytes > 0, 'Real gallery.db-wal is non-empty');
      assert.equal(parsed.guardWalMB, 0, 'resourceGuard.getWalSizeMB() returned 0 due to .data/ mismatch');
    });

    it('5b. confirms CpuPool.terminate() while classifyBatch() is pending hangs the Promise (500ms timeout race)', async () => {
      const builtCpuPoolPath = path.join(PROJECT_ROOT, 'dist', 'backend', 'runtime', 'cpuPool.js');
      assert.equal(fs.existsSync(builtCpuPoolPath), true, 'dist/backend/runtime/cpuPool.js must exist');

      const { cpuPool } = await import('../../dist/backend/runtime/cpuPool.js');
      const items = Array.from({ length: 400 }, (_, i) => ({
        id: `cpu-hang-${i}`,
        name: `4K-Video-Background-${i}.mp4`,
        width: 3840,
        height: 2160,
      }));

      const batchPromise = cpuPool.classifyBatch(items);
      assert.equal(cpuPool.isActive(), true, 'Worker thread should be active');

      // Terminate worker immediately while task is pending
      cpuPool.terminate();

      const raceResult = await Promise.race([
        batchPromise.then(() => 'RESOLVED').catch((e) => `REJECTED:${e?.message}`),
        new Promise<string>((resolve) => setTimeout(() => resolve('TIMED_OUT'), 500)),
      ]);
      console.log(`[PROBE 5b] CpuPool.terminate() during pending classifyBatch(): raceResult=${raceResult}`);
      assert.equal(raceResult, 'TIMED_OUT', 'classifyBatch() Promise hung indefinitely after CpuPool.terminate()');
    });

    it('5c. confirms db-maintenance fails inside BEGIN IMMEDIATE (database table is locked) and leaves catalog_meta MAX(last_maintenance_at) NULL in an infinite loop', () => {
      const maintTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galeria-maint-probe-'));
      try {
        const script = `
          import { migrate, db, closeDatabases } from './backend/database/db.js';
          import { ioCoordinator } from './backend/database/ioCoordinator.js';
          import { resourceGuard } from './backend/runtime/resourceGuard.js';
          import { jobOrchestrator } from './backend/runtime/jobOrchestrator.js';

          migrate();
          const initialMetaCount = db.prepare('SELECT COUNT(*) AS c FROM catalog_meta').get().c;
          resourceGuard.lastActivityAt = Date.now() - 20_000;
          jobOrchestrator.start();
          jobOrchestrator.tick();

          // Wait for db-maintenance attempt 1 to fail with 'database table is locked' and transition back to queued (backoff)
          const deadline = Date.now() + 5000;
          let firstJob = null;
          while (Date.now() < deadline) {
            firstJob = db
              .prepare("SELECT id, status, attempts, error_message FROM background_jobs WHERE type = 'db-maintenance' ORDER BY created_at ASC LIMIT 1")
              .get();
            if (firstJob && firstJob.attempts >= 1 && firstJob.status === 'queued') break;
            await new Promise((r) => setTimeout(r, 40));
          }

          // Also verify UPDATE catalog_meta modifies 0 rows when catalog_meta is empty
          const directUpdateChanges = db
            .prepare('UPDATE catalog_meta SET last_maintenance_at = unixepoch(), updated_at = unixepoch()')
            .run().changes;
          const maxMaintAfter = db.prepare('SELECT MAX(last_maintenance_at) AS t FROM catalog_meta').get().t;

          // Force attempt 2 immediately so first job reaches 'failed', then tick() again to observe re-enqueue loop
          db.prepare("UPDATE background_jobs SET run_after = unixepoch() - 1 WHERE id = ?").run(firstJob.id);
          jobOrchestrator.tick();

          const deadline2 = Date.now() + 5000;
          while (Date.now() < deadline2) {
            firstJob = db
              .prepare('SELECT id, status, attempts, error_message FROM background_jobs WHERE id = ?')
              .get(firstJob.id);
            if (firstJob?.status === 'failed') break;
            await new Promise((r) => setTimeout(r, 40));
          }

          // Wait for db-integrity to finish if running, then trigger tick() to confirm new db-maintenance is queued
          await ioCoordinator.drain(2000);
          resourceGuard.lastActivityAt = Date.now() - 20_000;
          jobOrchestrator.tick();
          await new Promise((r) => setTimeout(r, 100));

          const maintJobs = db
            .prepare("SELECT id, status, attempts, error_message FROM background_jobs WHERE type = 'db-maintenance' ORDER BY created_at ASC")
            .all();

          jobOrchestrator.stop();
          await ioCoordinator.drain(2000);
          await new Promise((r) => setTimeout(r, 150));
          closeDatabases();
          console.log(JSON.stringify({
            initialMetaCount,
            directUpdateChanges,
            maxMaintAfter,
            firstJobStatusAfter2Attempts: firstJob?.status ?? null,
            firstJobError: firstJob?.error_message ?? null,
            maintJobsCount: maintJobs.length,
            maintJobs,
          }));
        `;

        const out = spawnSync('npx', ['tsx', '--input-type=module', '-'], {
          cwd: PROJECT_ROOT,
          env: { ...process.env, DATA_DIR: maintTmpDir },
          input: script,
          encoding: 'utf8',
          shell: process.platform === 'win32',
        });
        assert.equal(out.status, 0, `Child failed: ${out.stderr}\n${out.stdout}`);
        const parsed = JSON.parse(out.stdout.trim().split('\n').pop()!);
        console.log(`[PROBE 5c] Isolated db-maintenance check: ${JSON.stringify(parsed)}`);
        assert.equal(parsed.initialMetaCount, 0, 'catalog_meta starts empty on fresh DB');
        assert.equal(parsed.directUpdateChanges, 0, 'UPDATE catalog_meta affects 0 rows when empty');
        assert.equal(parsed.maxMaintAfter, null, 'MAX(last_maintenance_at) stays NULL');
        assert.equal(parsed.firstJobStatusAfter2Attempts, 'failed', 'db-maintenance fails permanently after 2 attempts');
        assert.match(String(parsed.firstJobError), /database table is locked/i);
        assert.ok(parsed.maintJobsCount >= 2, 'tick() immediately enqueues a 2nd db-maintenance job in an infinite loop');
      } finally {
        try {
          fs.rmSync(maintTmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        } catch {}
      }
    });
  });
});
