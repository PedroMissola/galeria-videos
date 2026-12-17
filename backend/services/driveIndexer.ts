import crypto from 'node:crypto';
import { bumpCatalogVersion, db } from '../database/db.js';
import { computeDupSignatureJs } from '../database/enterpriseSchema.js';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { logger } from '../utils/logger.js';
import { driveApiJson } from './driveClient.js';
import { classifyVideoSpecs } from './taxonomy.js';
import { classifyVideoMetadata } from './videoClassifier.js';
import { getValidDriveAccessToken } from './driveAuth.js';
import { eventBus } from '../runtime/eventBus.js';
import { jobOrchestrator } from '../runtime/jobOrchestrator.js';
import type { DriveFolder } from '../types/index.js';

const BATCH_SIZE = 100;
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function assertValidDriveId(id: string, label = 'folderId'): string {
  const trimmed = String(id || '').trim();
  if (!DRIVE_ID_RE.test(trimmed)) {
    throw new Error(`${label} inválido`);
  }
  return trimmed;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeSqlLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

interface ScanJobRow {
  id: string;
  user_id: string;
  root_folder_id: string;
  root_folder_name: string;
  mode: 'full' | 'incremental';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  folders_discovered: number;
  videos_processed: number;
  videos_upserted: number;
  videos_deleted: number;
  cursor_state: string | null;
  error_message: string | null;
  started_at: number;
  finished_at: number | null;
  updated_at: number;
}

function updateJob(jobId: string, fields: Partial<ScanJobRow>) {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  const setSql = entries.map(([k]) => `${k} = ?`).join(', ');
  const values = entries.map(([, v]) => v);
  db.prepare(`UPDATE scan_jobs SET ${setSql}, updated_at = unixepoch() WHERE id = ?`).run(
    ...values,
    jobId,
  );

  const updated = db.prepare('SELECT * FROM scan_jobs WHERE id = ?').get(jobId) as ScanJobRow | undefined;
  if (updated) {
    eventBus.emitToUser(updated.user_id, 'job:progress', { scanJob: updated });
  }
}

async function poolAll<T, R>(
  items: T[],
  maxWorkers: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await task(items[current]);
    }
  }

  const workers = Array.from({ length: Math.min(items.length, maxWorkers) }, () => worker());
  await Promise.all(workers);
  return results;
}

const SQL_INS_VIDEO = `INSERT INTO videos (
       user_id, id, name, mime_type, size_bytes, created_time, modified_time,
       thumbnail_link, web_view_link, web_content_link, width, height,
       duration_seconds, folder_id, folder_name, folder_path,
       resolution_label, aspect_ratio_label,
       aspect_ratio_key, resolution_key, format_key,
       is_ultrawide, is_4k, is_1440p, is_1080p, is_720p, is_vertical, is_square, is_4_3,
       nome_principal, formato_resolucao, tags_extraidas, categoria_agrupamento, extensao,
       md5_checksum, dup_signature, seen_scan_id, cached_at
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?,
       ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?, unixepoch()
     )
     ON CONFLICT(user_id, id) DO UPDATE SET
       name                  = excluded.name,
       mime_type             = excluded.mime_type,
       size_bytes            = excluded.size_bytes,
       created_time          = excluded.created_time,
       modified_time         = excluded.modified_time,
       thumbnail_link        = COALESCE(excluded.thumbnail_link, videos.thumbnail_link),
       web_view_link         = excluded.web_view_link,
       web_content_link      = excluded.web_content_link,
       width                 = excluded.width,
       height                = excluded.height,
       duration_seconds      = excluded.duration_seconds,
       folder_id             = excluded.folder_id,
       folder_name           = excluded.folder_name,
       folder_path           = excluded.folder_path,
       resolution_label      = excluded.resolution_label,
       aspect_ratio_label    = excluded.aspect_ratio_label,
       aspect_ratio_key      = excluded.aspect_ratio_key,
       resolution_key        = excluded.resolution_key,
       format_key            = excluded.format_key,
       is_ultrawide          = excluded.is_ultrawide,
       is_4k                 = excluded.is_4k,
       is_1440p              = excluded.is_1440p,
       is_1080p              = excluded.is_1080p,
       is_720p               = excluded.is_720p,
       is_vertical           = excluded.is_vertical,
       is_square             = excluded.is_square,
       is_4_3                = excluded.is_4_3,
       nome_principal        = excluded.nome_principal,
       formato_resolucao     = excluded.formato_resolucao,
       tags_extraidas        = excluded.tags_extraidas,
       categoria_agrupamento = excluded.categoria_agrupamento,
       extensao              = excluded.extensao,
       md5_checksum          = excluded.md5_checksum,
       dup_signature         = excluded.dup_signature,
       seen_scan_id          = excluded.seen_scan_id,
       cached_at             = unixepoch()`;

const SQL_INS_PIPELINE = `INSERT INTO video_pipeline_metadata (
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

async function upsertVideoAndPipelineBatch(
  userId: string,
  scanId: string,
  items: Array<{ file: any; folderId: string; folderName: string; folderPath: string }>,
  signal?: AbortSignal,
) {
  if (items.length === 0) return;

  await ioCoordinator.writeInChunks(
    'drive-indexer:upsert',
    items,
    80,
    (slice, _writer, stmt) => {
      const insVideo = stmt(SQL_INS_VIDEO);
      const insPipeline = stmt(SQL_INS_PIPELINE);

      for (const { file, folderId, folderName, folderPath } of slice) {
        const meta = file.videoMediaMetadata || {};
        const rawWidth = Number(meta.width || 0);
        const rawHeight = Number(meta.height || 0);
        const durationMillis =
          typeof meta.durationMillis === 'string'
            ? parseInt(meta.durationMillis, 10)
            : Number(meta.durationMillis || 0);
        const durationSeconds = durationMillis > 0 ? durationMillis / 1000 : 0;

        const specs = classifyVideoSpecs(file.name, rawWidth, rawHeight);
        const cls = classifyVideoMetadata(file.name);
        const dupSig = computeDupSignatureJs(file.name, durationSeconds, file.md5Checksum ?? null);

        insVideo.run(
          userId,
          file.id,
          file.name,
          file.mimeType || 'video/mp4',
          file.size ? parseInt(file.size, 10) || 0 : 0,
          file.createdTime ?? file.modifiedTime ?? null,
          file.modifiedTime ?? null,
          file.thumbnailLink ?? null,
          file.webViewLink ?? null,
          file.webContentLink ?? null,
          specs.width,
          specs.height,
          durationSeconds,
          folderId,
          folderName,
          folderPath,
          specs.resolutionLabel,
          specs.aspectRatioLabel,
          specs.aspectRatioKey,
          specs.resolutionKey,
          specs.formatKey,
          specs.isUltrawide ? 1 : 0,
          specs.is4K ? 1 : 0,
          specs.is1440p ? 1 : 0,
          specs.is1080p ? 1 : 0,
          specs.is720p ? 1 : 0,
          specs.isVertical ? 1 : 0,
          specs.isSquare ? 1 : 0,
          specs.is4_3 ? 1 : 0,
          cls.nomePrincipal,
          specs.formatKey,
          JSON.stringify(cls.tagsExtraidas),
          cls.categoriaAgrupamento,
          cls.extensao,
          file.md5Checksum ?? null,
          dupSig,
          scanId,
        );

        insPipeline.run(
          userId,
          file.id,
          file.name,
          cls.nomePrincipal,
          specs.formatKey,
          JSON.stringify(cls.tagsExtraidas),
          JSON.stringify(cls.tagsClassificadas),
          cls.categoriaAgrupamento,
          cls.extensao,
          cls.prefixo,
          cls.sufixo,
          cls.isRegexValid ? 1 : 0,
        );
      }
    },
    { priority: 'normal', signal },
  );
}

function refreshSubfolderVideoCounts(userId: string) {
  db.prepare(
    `UPDATE subfolders
     SET video_count = (
       SELECT COUNT(*) FROM videos v
       WHERE v.user_id = subfolders.user_id AND v.folder_id = subfolders.id
     )
     WHERE user_id = ?`,
  ).run(userId);
}

async function runFullScan(job: ScanJobRow, signal: AbortSignal) {
  const userId = job.user_id;
  const rootFolderId = assertValidDriveId(job.root_folder_id, 'rootFolderId');

  updateJob(job.id, { phase: 'discovering_folders' });

  // Capture Drive changes startPageToken BEFORE scanning so future incremental syncs catch any concurrent edits
  const startTokenRes = await driveApiJson<{ startPageToken: string }>({
    userId,
    path: '/changes/startPageToken?supportsAllDrives=true',
    signal,
  });
  const capturedStartPageToken = startTokenRes.startPageToken;

  const rootMeta = await driveApiJson<{ id: string; name?: string; parents?: string[] }>({
    userId,
    path: `/files/${encodeURIComponent(rootFolderId)}?fields=id,name,parents&supportsAllDrives=true`,
    signal,
  });

  const rootName = rootMeta.name || job.root_folder_name || 'FUNDOS';
  const rootParentId = rootMeta.parents?.[0];

  db.transaction(() => {
    db.prepare('DELETE FROM root_folders WHERE user_id = ?').run(userId);
    db.prepare(
      `INSERT INTO root_folders (user_id, id, name, parent_id, path)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(userId, rootFolderId, rootName, rootParentId ?? null, rootName);
  })();

  const folderMap = new Map<string, DriveFolder>();
  folderMap.set(rootFolderId, {
    id: rootFolderId,
    name: rootName,
    parentId: rootParentId,
    path: rootName,
  });

  const upsertFolder = db.prepare(
    `INSERT INTO subfolders (user_id, id, name, parent_id, path, video_count, seen_scan_id)
     VALUES (?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       name         = excluded.name,
       parent_id    = excluded.parent_id,
       path         = excluded.path,
       seen_scan_id = excluded.seen_scan_id`,
  );

  // Persist root folder in subfolders list as well so folder_id references resolve cleanly
  upsertFolder.run(userId, rootFolderId, rootName, rootParentId ?? null, rootName, job.id);

  // BFS subfolder discovery
  const queue: string[] = [rootFolderId];
  let foldersDiscovered = 1;

  while (queue.length > 0) {
    if (signal.aborted) throw new Error('AbortError');
    const batch = queue.splice(0, 15);
    const parentQueries = batch
      .map((id) => `'${escapeDriveQueryValue(assertValidDriveId(id, 'folderId'))}' in parents`)
      .join(' or ');
    const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and (${parentQueries})`;

    let pageToken: string | undefined;
    do {
      if (signal.aborted) throw new Error('AbortError');
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const data = await driveApiJson<{
        files?: Array<{ id: string; name: string; parents?: string[] }>;
        nextPageToken?: string;
      }>({
        userId,
        path: `/files?q=${encodeURIComponent(
          query,
        )}&fields=nextPageToken,files(id,name,parents)&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`,
        signal,
      });

      const discoveredBatch: DriveFolder[] = [];
      for (const item of data.files || []) {
        if (!DRIVE_ID_RE.test(item.id) || folderMap.has(item.id)) continue;
        const parentId = item.parents?.[0];
        const parentFolder = parentId ? folderMap.get(parentId) : undefined;
        const fullPath = `${parentFolder ? parentFolder.path : rootName} / ${item.name}`;
        const folderObj: DriveFolder = {
          id: item.id,
          name: item.name,
          parentId,
          path: fullPath,
        };
        folderMap.set(item.id, folderObj);
        queue.push(item.id);
        discoveredBatch.push(folderObj);
      }

      if (discoveredBatch.length > 0) {
        db.transaction(() => {
          for (const f of discoveredBatch) {
            upsertFolder.run(userId, f.id, f.name, f.parentId ?? null, f.path, job.id);
          }
        })();
        foldersDiscovered += discoveredBatch.length;
        updateJob(job.id, { folders_discovered: foldersDiscovered });
      }

      pageToken = data.nextPageToken;
    } while (pageToken);
  }

  // Fetch videos in chunks of 15 folders with max 3 concurrent workers
  updateJob(job.id, { phase: 'indexing_videos', folders_discovered: foldersDiscovered });

  const folderIds = Array.from(folderMap.keys());
  const folderChunks: string[][] = [];
  for (let i = 0; i < folderIds.length; i += 15) {
    folderChunks.push(folderIds.slice(i, i + 15));
  }

  let videosProcessed = 0;
  let videosUpserted = 0;
  const upsertedIds: string[] = [];

  await poolAll(folderChunks, 3, async (chunk) => {
    const parentQueries = chunk
      .map((id) => `'${escapeDriveQueryValue(assertValidDriveId(id, 'folderId'))}' in parents`)
      .join(' or ');
    const query = `mimeType contains 'video/' and trashed = false and (${parentQueries})`;
    let pageToken: string | undefined;

    do {
      if (signal.aborted) throw new Error('AbortError');
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const fields =
        'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,webViewLink,webContentLink,iconLink,md5Checksum,videoMediaMetadata,parents)';

      const data = await driveApiJson<{ files?: any[]; nextPageToken?: string }>({
        userId,
        path: `/files?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(
          fields,
        )}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`,
        signal,
      });

      const files = data.files || [];
      const batchItems = files.map((file) => {
        if (upsertedIds.length < 100) upsertedIds.push(file.id);
        const parentId = file.parents?.[0];
        const folder = parentId ? folderMap.get(parentId) : undefined;
        return {
          file,
          folderId: folder?.id || parentId || rootFolderId,
          folderName: folder?.name || rootName,
          folderPath: folder?.path || rootName,
        };
      });

      await upsertVideoAndPipelineBatch(userId, job.id, batchItems, signal);

      videosProcessed += files.length;
      videosUpserted += files.length;
      updateJob(job.id, {
        videos_processed: videosProcessed,
        videos_upserted: videosUpserted,
      });

      pageToken = data.nextPageToken;
    } while (pageToken);
  });

  if (signal.aborted) throw new Error('AbortError');

  // Finalize: remove orphaned items not seen in this complete full scan
  updateJob(job.id, { phase: 'finalizing' });
  let deletedCount = 0;
  db.transaction(() => {
    const delVideos = db
      .prepare("DELETE FROM videos WHERE user_id = ? AND COALESCE(seen_scan_id, '') != ?")
      .run(userId, job.id);
    deletedCount = delVideos.changes;

    db.prepare(
      `DELETE FROM video_pipeline_metadata
       WHERE user_id = ? AND video_id NOT IN (SELECT id FROM videos WHERE user_id = ?)`,
    ).run(userId, userId);

    db.prepare("DELETE FROM subfolders WHERE user_id = ? AND COALESCE(seen_scan_id, '') != ?").run(
      userId,
      job.id,
    );

    refreshSubfolderVideoCounts(userId);

    db.prepare(
      `INSERT INTO drive_sync_state (user_id, root_folder_id, root_folder_name, start_page_token, last_full_sync_at, updated_at)
       VALUES (?, ?, ?, ?, unixepoch(), unixepoch())
       ON CONFLICT(user_id) DO UPDATE SET
         root_folder_id    = excluded.root_folder_id,
         root_folder_name  = excluded.root_folder_name,
         start_page_token  = excluded.start_page_token,
         last_full_sync_at = unixepoch(),
         updated_at        = unixepoch()`,
    ).run(userId, rootFolderId, rootName, capturedStartPageToken);
  })();

  const version = bumpCatalogVersion(userId, { markDirtyCount: videosUpserted });
  eventBus.emitToUser(userId, 'catalog:delta', {
    version,
    source: 'drive-sync',
    mode: 'full',
    upserted: videosUpserted,
    deleted: deletedCount,
  });

  updateJob(job.id, {
    status: 'completed',
    phase: 'completed',
    videos_deleted: deletedCount,
    finished_at: Math.floor(Date.now() / 1000),
  });

  return { mode: 'full' as const, videosUpserted, videosDeleted: deletedCount, upsertedIds };
}

async function discoverAndIndexSubtree(opts: {
  userId: string;
  scanId: string;
  startFolder: DriveFolder;
  folderMap: Map<string, DriveFolder>;
  upsertFolder: any;
  signal: AbortSignal;
  upsertedIds: string[];
}): Promise<number> {
  const { userId, scanId, startFolder, folderMap, upsertFolder, signal, upsertedIds } = opts;
  const discoveredIds: string[] = [startFolder.id];
  const queue: string[] = [startFolder.id];

  while (queue.length > 0) {
    if (signal.aborted) throw new Error('AbortError');
    const batch = queue.splice(0, 15);
    const parentQueries = batch
      .map((id) => `'${escapeDriveQueryValue(assertValidDriveId(id, 'folderId'))}' in parents`)
      .join(' or ');
    const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and (${parentQueries})`;

    let pageToken: string | undefined;
    do {
      if (signal.aborted) throw new Error('AbortError');
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const data = await driveApiJson<{
        files?: Array<{ id: string; name: string; parents?: string[] }>;
        nextPageToken?: string;
      }>({
        userId,
        path: `/files?q=${encodeURIComponent(
          query,
        )}&fields=nextPageToken,files(id,name,parents)&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`,
        signal,
      });

      const batchFolders: DriveFolder[] = [];
      for (const item of data.files || []) {
        if (!DRIVE_ID_RE.test(item.id) || folderMap.has(item.id)) continue;
        const parentId = item.parents?.[0];
        const parentFolder = parentId ? folderMap.get(parentId) : undefined;
        const fullPath = `${parentFolder ? parentFolder.path : startFolder.path} / ${item.name}`;
        const fObj: DriveFolder = { id: item.id, name: item.name, parentId, path: fullPath };
        folderMap.set(item.id, fObj);
        queue.push(item.id);
        discoveredIds.push(item.id);
        batchFolders.push(fObj);
      }

      if (batchFolders.length > 0) {
        db.transaction(() => {
          for (const f of batchFolders) {
            upsertFolder.run(userId, f.id, f.name, f.parentId ?? null, f.path, scanId);
          }
        })();
      }

      pageToken = data.nextPageToken;
    } while (pageToken);
  }

  let subtreeVideosUpserted = 0;
  const chunks: string[][] = [];
  for (let i = 0; i < discoveredIds.length; i += 15) {
    chunks.push(discoveredIds.slice(i, i + 15));
  }

  await poolAll(chunks, 3, async (chunk) => {
    const parentQueries = chunk
      .map((id) => `'${escapeDriveQueryValue(assertValidDriveId(id, 'folderId'))}' in parents`)
      .join(' or ');
    const query = `mimeType contains 'video/' and trashed = false and (${parentQueries})`;
    let pageToken: string | undefined;

    do {
      if (signal.aborted) throw new Error('AbortError');
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const fields =
        'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,webViewLink,webContentLink,iconLink,md5Checksum,videoMediaMetadata,parents)';

      const data = await driveApiJson<{ files?: any[]; nextPageToken?: string }>({
        userId,
        path: `/files?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(
          fields,
        )}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`,
        signal,
      });

      const files = data.files || [];
      const batchItems = files.map((file) => {
        if (upsertedIds.length < 100) upsertedIds.push(file.id);
        const parentId = file.parents?.[0];
        const folder = parentId ? folderMap.get(parentId) : undefined;
        return {
          file,
          folderId: folder?.id || parentId || startFolder.id,
          folderName: folder?.name || startFolder.name,
          folderPath: folder?.path || startFolder.path,
        };
      });

      await upsertVideoAndPipelineBatch(userId, scanId, batchItems, signal);

      subtreeVideosUpserted += files.length;
      pageToken = data.nextPageToken;
    } while (pageToken);
  });

  return subtreeVideosUpserted;
}

async function runIncrementalScan(job: ScanJobRow, signal: AbortSignal) {
  const userId = job.user_id;
  const rootFolderId = assertValidDriveId(job.root_folder_id, 'rootFolderId');

  const syncState = db
    .prepare('SELECT * FROM drive_sync_state WHERE user_id = ?')
    .get(userId) as { start_page_token?: string; root_folder_id?: string; root_folder_name?: string } | undefined;

  if (!syncState?.start_page_token || syncState.root_folder_id !== rootFolderId) {
    return runFullScan(job, signal);
  }

  updateJob(job.id, { phase: 'syncing_changes' });

  const folderRows = db
    .prepare('SELECT id, name, parent_id, path FROM subfolders WHERE user_id = ?')
    .all(userId) as Array<{ id: string; name: string; parent_id: string | null; path: string }>;

  const folderMap = new Map<string, DriveFolder>();
  for (const r of folderRows) {
    folderMap.set(r.id, { id: r.id, name: r.name, parentId: r.parent_id ?? undefined, path: r.path });
  }
  if (!folderMap.has(rootFolderId)) {
    folderMap.set(rootFolderId, {
      id: rootFolderId,
      name: job.root_folder_name || syncState.root_folder_name || 'FUNDOS',
      path: job.root_folder_name || syncState.root_folder_name || 'FUNDOS',
    });
  }

  let pageToken: string | undefined = syncState.start_page_token;
  let newStartPageToken: string | undefined;
  let videosProcessed = 0;
  let videosUpserted = 0;
  let videosDeleted = 0;
  const upsertedIds: string[] = [];

  const upsertFolder = db.prepare(
    `INSERT INTO subfolders (user_id, id, name, parent_id, path, video_count, seen_scan_id)
     VALUES (?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       name         = excluded.name,
       parent_id    = excluded.parent_id,
       path         = excluded.path,
       seen_scan_id = excluded.seen_scan_id`,
  );

  const fields =
    'nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,trashed,size,createdTime,modifiedTime,thumbnailLink,webViewLink,webContentLink,iconLink,md5Checksum,videoMediaMetadata,parents))';

  while (pageToken) {
    if (signal.aborted) throw new Error('AbortError');

    let data: {
      nextPageToken?: string;
      newStartPageToken?: string;
      changes?: Array<{ fileId: string; removed?: boolean; file?: any }>;
    };
    try {
      data = await driveApiJson({
        userId,
        path: `/changes?pageToken=${encodeURIComponent(
          pageToken,
        )}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=${encodeURIComponent(fields)}`,
        signal,
      });
    } catch (err: any) {
      if (err?.status === 410) {
        logger.warn('Google Drive change token expired (410 Gone); falling back to full scan', {
          userId,
          jobId: job.id,
        });
        db.prepare(
          'UPDATE drive_sync_state SET start_page_token = NULL, updated_at = unixepoch() WHERE user_id = ?',
        ).run(userId);
        updateJob(job.id, { mode: 'full', phase: 'fallback_full_scan' });
        return await runFullScan({ ...job, mode: 'full' }, signal);
      }
      throw err;
    }

    const changes = data.changes || [];
    const videosToUpsert: Array<{ file: any; folderId: string; folderName: string; folderPath: string }> = [];
    const idsToDelete: string[] = [];
    const newlyAddedFolders: DriveFolder[] = [];
    const folderChanges: any[] = [];
    const videoChanges: any[] = [];

    // Phase 1: Removed / trashed items and classify remaining changes (folders before videos)
    for (const ch of changes) {
      const file = ch.file;
      const isRemoved = ch.removed || !file || file.trashed;

      if (isRemoved) {
        idsToDelete.push(ch.fileId);
        if (folderMap.has(ch.fileId) && ch.fileId !== rootFolderId) {
          const removedFolder = folderMap.get(ch.fileId)!;
          const likePrefix = `${escapeSqlLike(removedFolder.path)} / %`;
          folderMap.delete(ch.fileId);
          db.transaction(() => {
            db.prepare(
              "DELETE FROM subfolders WHERE user_id = ? AND (id = ? OR path LIKE ? ESCAPE '\\')",
            ).run(userId, ch.fileId, likePrefix);
            const delV = db
              .prepare(
                "DELETE FROM videos WHERE user_id = ? AND (folder_id = ? OR folder_path LIKE ? ESCAPE '\\')",
              )
              .run(userId, ch.fileId, likePrefix);
            videosDeleted += delV.changes;
          })();
          for (const [fId, fVal] of folderMap.entries()) {
            if (fVal.path.startsWith(`${removedFolder.path} / `)) {
              folderMap.delete(fId);
            }
          }
        }
        continue;
      }

      if (file.mimeType === 'application/vnd.google-apps.folder') {
        folderChanges.push(file);
      } else if (typeof file.mimeType === 'string' && file.mimeType.startsWith('video/')) {
        videoChanges.push(file);
      }
    }

    // Phase 2: Process folders first (iteratively so child folders in the same page resolve parents created earlier on the page)
    let pendingFolders = folderChanges;
    while (pendingFolders.length > 0) {
      const deferred: any[] = [];
      let progressed = false;

      for (const file of pendingFolders) {
        const parentId = file.parents?.[0];
        const parentFolder = parentId ? folderMap.get(parentId) : undefined;

        if (!parentFolder) {
          deferred.push(file);
          continue;
        }

        progressed = true;
        const existingFolder = folderMap.get(file.id);
        const fullPath = `${parentFolder.path} / ${file.name}`;
        const folderObj: DriveFolder = { id: file.id, name: file.name, parentId, path: fullPath };
        folderMap.set(file.id, folderObj);
        upsertFolder.run(userId, file.id, file.name, parentId ?? null, fullPath, job.id);

        if (!existingFolder) {
          newlyAddedFolders.push(folderObj);
        } else if (existingFolder.path !== fullPath || existingFolder.name !== file.name) {
          const oldPath = existingFolder.path;
          const oldPrefix = `${oldPath} / `;
          const newPrefix = `${fullPath} / `;
          const oldLikePrefix = `${escapeSqlLike(oldPrefix)}%`;

          db.transaction(() => {
            db.prepare(
              `UPDATE subfolders
               SET path = ? || SUBSTR(path, ?)
               WHERE user_id = ? AND path LIKE ? ESCAPE '\\'`,
            ).run(newPrefix, oldPrefix.length + 1, userId, oldLikePrefix);

            db.prepare(
              `UPDATE videos
               SET folder_name = ?, folder_path = ?
               WHERE user_id = ? AND folder_id = ?`,
            ).run(file.name, fullPath, userId, file.id);

            db.prepare(
              `UPDATE videos
               SET folder_path = ? || SUBSTR(folder_path, ?)
               WHERE user_id = ? AND folder_path LIKE ? ESCAPE '\\'`,
            ).run(newPrefix, oldPrefix.length + 1, userId, oldLikePrefix);
          })();

          for (const [fId, fVal] of folderMap.entries()) {
            if (fVal.path.startsWith(oldPrefix)) {
              folderMap.set(fId, {
                ...fVal,
                path: `${newPrefix}${fVal.path.slice(oldPrefix.length)}`,
              });
            }
          }
        }
      }

      if (!progressed) {
        // Remaining folders have no parent in folderMap -> moved outside tracked root tree
        for (const file of deferred) {
          if (folderMap.has(file.id) && file.id !== rootFolderId) {
            const movedOut = folderMap.get(file.id)!;
            const movedLikePrefix = `${escapeSqlLike(movedOut.path)} / %`;
            folderMap.delete(file.id);
            db.transaction(() => {
              db.prepare(
                "DELETE FROM subfolders WHERE user_id = ? AND (id = ? OR path LIKE ? ESCAPE '\\')",
              ).run(userId, file.id, movedLikePrefix);
              const delV = db
                .prepare(
                  "DELETE FROM videos WHERE user_id = ? AND (folder_id = ? OR folder_path LIKE ? ESCAPE '\\')",
                )
                .run(userId, file.id, movedLikePrefix);
              videosDeleted += delV.changes;
            })();
            for (const [fId, fVal] of folderMap.entries()) {
              if (fVal.path.startsWith(`${movedOut.path} / `)) {
                folderMap.delete(fId);
              }
            }
          }
        }
        break;
      }

      pendingFolders = deferred;
    }

    // Phase 3: Process videos after all folders on this page are resolved in folderMap
    for (const file of videoChanges) {
      const parentId = file.parents?.[0];
      const parentFolder = parentId ? folderMap.get(parentId) : undefined;

      if (parentFolder) {
        if (upsertedIds.length < 100) upsertedIds.push(file.id);
        videosToUpsert.push({
          file,
          folderId: parentFolder.id,
          folderName: parentFolder.name,
          folderPath: parentFolder.path,
        });
      } else {
        idsToDelete.push(file.id);
      }
    }

    for (const addedFolder of newlyAddedFolders) {
      const addedCount = await discoverAndIndexSubtree({
        userId,
        scanId: job.id,
        startFolder: addedFolder,
        folderMap,
        upsertFolder,
        signal,
        upsertedIds,
      });
      videosUpserted += addedCount;
    }

    if (idsToDelete.length > 0) {
      db.transaction(() => {
        const delVideo = db.prepare('DELETE FROM videos WHERE user_id = ? AND id = ?');
        const delPipe = db.prepare('DELETE FROM video_pipeline_metadata WHERE user_id = ? AND video_id = ?');
        for (const id of idsToDelete) {
          const info = delVideo.run(userId, id);
          if (info.changes > 0) videosDeleted += info.changes;
          delPipe.run(userId, id);
        }
      })();
    }

    if (videosToUpsert.length > 0) {
      await upsertVideoAndPipelineBatch(userId, job.id, videosToUpsert, signal);
      videosUpserted += videosToUpsert.length;
    }

    videosProcessed += changes.length;
    pageToken = data.nextPageToken;
    if (data.newStartPageToken) {
      newStartPageToken = data.newStartPageToken;
    }

    // Persist incremental token checkpoint after every page
    const checkpointToken = pageToken || newStartPageToken;
    if (checkpointToken) {
      db.prepare(
        `UPDATE drive_sync_state SET start_page_token = ?, updated_at = unixepoch() WHERE user_id = ?`,
      ).run(checkpointToken, userId);
    }

    updateJob(job.id, {
      folders_discovered: folderMap.size,
      videos_processed: videosProcessed,
      videos_upserted: videosUpserted,
      videos_deleted: videosDeleted,
    });
  }

  db.transaction(() => {
    refreshSubfolderVideoCounts(userId);
    if (newStartPageToken) {
      db.prepare(
        `UPDATE drive_sync_state
         SET start_page_token = ?, last_incremental_sync_at = unixepoch(), updated_at = unixepoch()
         WHERE user_id = ?`,
      ).run(newStartPageToken, userId);
    }
  })();

  const version =
    videosUpserted > 0 || videosDeleted > 0
      ? bumpCatalogVersion(userId, { markDirtyCount: videosUpserted })
      : undefined;

  if (version !== undefined) {
    eventBus.emitToUser(userId, 'catalog:delta', {
      version,
      source: 'drive-sync',
      mode: 'incremental',
      upserted: videosUpserted,
      deleted: videosDeleted,
    });
  }

  updateJob(job.id, {
    status: 'completed',
    phase: 'completed',
    finished_at: Math.floor(Date.now() / 1000),
  });

  return { mode: 'incremental' as const, videosUpserted, videosDeleted, upsertedIds };
}

export async function executeDriveSyncJob(opts: {
  scanJobId?: string;
  userId: string;
  rootFolderId: string;
  rootFolderName: string;
  forceFull: boolean;
  signal: AbortSignal;
}) {
  const { userId, rootFolderName, forceFull, signal } = opts;
  const rootFolderId = assertValidDriveId(opts.rootFolderId, 'rootFolderId');

  let job: ScanJobRow | undefined;
  if (opts.scanJobId) {
    job = db.prepare('SELECT * FROM scan_jobs WHERE id = ?').get(opts.scanJobId) as ScanJobRow | undefined;
  }

  if (!job) {
    const syncState = db
      .prepare('SELECT root_folder_id, start_page_token FROM drive_sync_state WHERE user_id = ?')
      .get(userId) as { root_folder_id?: string; start_page_token?: string } | undefined;

    const canIncremental =
      !forceFull &&
      Boolean(syncState?.start_page_token) &&
      syncState?.root_folder_id === rootFolderId;

    const mode: 'full' | 'incremental' = canIncremental ? 'incremental' : 'full';
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO scan_jobs (id, user_id, root_folder_id, root_folder_name, mode, status, phase)
       VALUES (?, ?, ?, ?, ?, 'running', 'starting')`,
    ).run(id, userId, rootFolderId, rootFolderName, mode);
    job = db.prepare('SELECT * FROM scan_jobs WHERE id = ?').get(id) as ScanJobRow;
  } else {
    updateJob(job.id, { status: 'running', phase: 'starting', error_message: null });
  }

  try {
    await getValidDriveAccessToken(userId);
    if (job.mode === 'incremental') {
      return await runIncrementalScan(job, signal);
    }
    return await runFullScan(job, signal);
  } catch (err: any) {
    const isCancelled = signal.aborted || err?.message === 'AbortError';
    updateJob(job.id, {
      status: isCancelled ? 'cancelled' : 'failed',
      phase: isCancelled ? 'cancelled' : 'failed',
      error_message: isCancelled ? 'Cancelado pelo usuário' : err?.message || 'Erro desconhecido na indexação',
      finished_at: Math.floor(Date.now() / 1000),
    });
    throw err;
  }
}

export function startScanJob(
  userId: string,
  rawRootFolderId: string,
  rootFolderName = 'FUNDOS',
  forceFull = false,
): ScanJobRow {
  const rootFolderId = assertValidDriveId(rawRootFolderId, 'rootFolderId');
  const existing = db
    .prepare(
      `SELECT * FROM scan_jobs
       WHERE user_id = ? AND status IN ('queued', 'running')
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(userId) as ScanJobRow | undefined;

  if (existing) {
    if (forceFull && existing.mode !== 'full') {
      if (existing.status === 'queued') {
        db.prepare(
          `UPDATE scan_jobs
           SET mode = 'full', root_folder_id = ?, root_folder_name = ?, updated_at = unixepoch()
           WHERE id = ?`,
        ).run(rootFolderId, rootFolderName, existing.id);

        const bgQueued = db
          .prepare(
            `SELECT id FROM background_jobs
             WHERE user_id = ? AND type = 'drive-sync' AND status = 'queued'
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(userId) as { id: string } | undefined;

        if (bgQueued) {
          db.prepare(
            `UPDATE background_jobs SET payload_json = ?, updated_at = unixepoch() WHERE id = ?`,
          ).run(
            JSON.stringify({
              scanJobId: existing.id,
              rootFolderId,
              rootFolderName,
              forceFull: true,
            }),
            bgQueued.id,
          );
        }

        return db.prepare('SELECT * FROM scan_jobs WHERE id = ?').get(existing.id) as ScanJobRow;
      }

      // Active job is running incrementally; cancel it and queue a fresh full scan below
      cancelScanJob(userId);
    } else {
      jobOrchestrator.enqueue({
        userId,
        type: 'drive-sync',
        priority: 100,
        payload: {
          scanJobId: existing.id,
          rootFolderId: existing.root_folder_id,
          rootFolderName: existing.root_folder_name,
          forceFull,
        },
      });
      return existing;
    }
  }

  const syncState = db
    .prepare('SELECT root_folder_id, start_page_token FROM drive_sync_state WHERE user_id = ?')
    .get(userId) as { root_folder_id?: string; start_page_token?: string } | undefined;

  const canIncremental =
    !forceFull &&
    Boolean(syncState?.start_page_token) &&
    syncState?.root_folder_id === rootFolderId;

  const mode: 'full' | 'incremental' = canIncremental ? 'incremental' : 'full';
  const id = crypto.randomUUID();

  db.prepare(
    `INSERT INTO scan_jobs (id, user_id, root_folder_id, root_folder_name, mode, status, phase)
     VALUES (?, ?, ?, ?, ?, 'queued', 'queued')`,
  ).run(id, userId, rootFolderId, rootFolderName, mode);

  const created = db.prepare('SELECT * FROM scan_jobs WHERE id = ?').get(id) as ScanJobRow;
  jobOrchestrator.enqueue({
    userId,
    type: 'drive-sync',
    priority: 100,
    payload: { scanJobId: id, rootFolderId, rootFolderName, forceFull },
  });
  return created;
}

export function getScanStatus(userId: string) {
  const activeJob = db
    .prepare(
      `SELECT * FROM scan_jobs
       WHERE user_id = ? AND status IN ('queued', 'running')
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(userId) as ScanJobRow | undefined;

  const latestJob = db
    .prepare(
      `SELECT * FROM scan_jobs
       WHERE user_id = ?
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(userId) as ScanJobRow | undefined;

  const syncState = db
    .prepare('SELECT * FROM drive_sync_state WHERE user_id = ?')
    .get(userId) as any;

  return {
    activeJob: activeJob ?? null,
    latestJob: latestJob ?? null,
    syncState: syncState ?? null,
  };
}

export function cancelScanJob(userId: string): boolean {
  const bgJobs = db
    .prepare(
      `SELECT id FROM background_jobs
       WHERE user_id = ? AND type = 'drive-sync' AND status IN ('queued', 'running')`,
    )
    .all(userId) as Array<{ id: string }>;

  for (const bg of bgJobs) {
    jobOrchestrator.cancelJob(userId, bg.id);
  }

  const info = db
    .prepare(
      `UPDATE scan_jobs
       SET status = 'cancelled', phase = 'cancelled', finished_at = unixepoch(), updated_at = unixepoch()
       WHERE user_id = ? AND status IN ('queued', 'running')`,
    )
    .run(userId);

  return info.changes > 0 || bgJobs.length > 0;
}

export function recoverInterruptedScanJobs() {
  const interrupted = db
    .prepare(
      `SELECT * FROM scan_jobs
       WHERE status IN ('queued', 'running')
       ORDER BY started_at ASC`,
    )
    .all() as ScanJobRow[];

  if (interrupted.length === 0) return;

  db.prepare(
    `UPDATE scan_jobs
     SET status = 'queued', phase = 'recovering', updated_at = unixepoch()
     WHERE status IN ('queued', 'running')`,
  ).run();

  for (const job of interrupted) {
    jobOrchestrator.enqueue({
      userId: job.user_id,
      type: 'drive-sync',
      priority: 80,
      payload: {
        scanJobId: job.id,
        rootFolderId: job.root_folder_id,
        rootFolderName: job.root_folder_name,
        forceFull: job.mode === 'full',
      },
    });
  }

  logger.info('Recovered interrupted scan jobs into orchestrator', { count: interrupted.length });
}
