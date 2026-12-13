import crypto from 'node:crypto';
import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';
import { driveApiJson } from './driveClient.js';
import { classifyVideoSpecs } from './taxonomy.js';
import { classifyVideoMetadata } from './videoClassifier.js';
import { getValidDriveAccessToken } from './driveAuth.js';
import type { DriveFolder } from '../types/index.js';

const MAX_CONCURRENT_JOBS = 2;
const BATCH_SIZE = 100;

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

const activeControllers = new Map<string, AbortController>();
const jobQueue: string[] = [];
let runningCount = 0;

function updateJob(jobId: string, fields: Partial<ScanJobRow>) {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  const setSql = entries.map(([k]) => `${k} = ?`).join(', ');
  const values = entries.map(([, v]) => v);
  db.prepare(`UPDATE scan_jobs SET ${setSql}, updated_at = unixepoch() WHERE id = ?`).run(
    ...values,
    jobId,
  );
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

function upsertVideoAndPipelineBatch(
  userId: string,
  scanId: string,
  items: Array<{ file: any; folderId: string; folderName: string; folderPath: string }>,
) {
  if (items.length === 0) return;

  const insVideo = db.prepare(
    `INSERT INTO videos (
       user_id, id, name, mime_type, size_bytes, created_time, modified_time,
       thumbnail_link, web_view_link, web_content_link, width, height,
       duration_seconds, folder_id, folder_name, folder_path,
       resolution_label, aspect_ratio_label,
       aspect_ratio_key, resolution_key, format_key,
       is_ultrawide, is_4k, is_1440p, is_1080p, is_720p, is_vertical, is_square, is_4_3,
       nome_principal, formato_resolucao, tags_extraidas, categoria_agrupamento, extensao,
       md5_checksum, seen_scan_id, cached_at
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?,
       ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, unixepoch()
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
       seen_scan_id          = excluded.seen_scan_id,
       cached_at             = unixepoch()`,
  );

  const insPipeline = db.prepare(
    `INSERT INTO video_pipeline_metadata (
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
       processed_at          = unixepoch()`,
  );

  db.transaction(() => {
    for (const { file, folderId, folderName, folderPath } of items) {
      const meta = file.videoMediaMetadata || {};
      const rawWidth = Number(meta.width || 0);
      const rawHeight = Number(meta.height || 0);
      const durationMillis =
        typeof meta.durationMillis === 'string'
          ? parseInt(meta.durationMillis, 10)
          : Number(meta.durationMillis || 0);
      const durationSeconds = durationMillis > 0 ? durationMillis / 1000 : 0;
      const sizeBytes = parseInt(file.size || '0', 10) || 0;

      const specs = classifyVideoSpecs(file.name, rawWidth, rawHeight);
      const cls = classifyVideoMetadata(file.name);

      insVideo.run(
        userId,
        file.id,
        file.name,
        file.mimeType || 'video/mp4',
        sizeBytes,
        file.createdTime ?? null,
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
  })();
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
  const rootFolderId = job.root_folder_id;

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
    const parentQueries = batch.map((id) => `'${id}' in parents`).join(' or ');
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
        if (folderMap.has(item.id)) continue;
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

  await poolAll(folderChunks, 3, async (chunk) => {
    const parentQueries = chunk.map((id) => `'${id}' in parents`).join(' or ');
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
        const parentId = file.parents?.[0];
        const folder = parentId ? folderMap.get(parentId) : undefined;
        return {
          file,
          folderId: folder?.id || parentId || rootFolderId,
          folderName: folder?.name || rootName,
          folderPath: folder?.path || rootName,
        };
      });

      for (let i = 0; i < batchItems.length; i += BATCH_SIZE) {
        const slice = batchItems.slice(i, i + BATCH_SIZE);
        upsertVideoAndPipelineBatch(userId, job.id, slice);
      }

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

  updateJob(job.id, {
    status: 'completed',
    phase: 'completed',
    videos_deleted: deletedCount,
    finished_at: Math.floor(Date.now() / 1000),
  });
}

async function runIncrementalScan(job: ScanJobRow, signal: AbortSignal) {
  const userId = job.user_id;
  const rootFolderId = job.root_folder_id;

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

    const data: {
      nextPageToken?: string;
      newStartPageToken?: string;
      changes?: Array<{ fileId: string; removed?: boolean; file?: any }>;
    } = await driveApiJson({
      userId,
      path: `/changes?pageToken=${encodeURIComponent(
        pageToken,
      )}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=${encodeURIComponent(fields)}`,
      signal,
    });

    const changes = data.changes || [];
    const videosToUpsert: Array<{ file: any; folderId: string; folderName: string; folderPath: string }> = [];
    const idsToDelete: string[] = [];

    for (const ch of changes) {
      const file = ch.file;
      const isRemoved = ch.removed || !file || file.trashed;

      if (isRemoved) {
        idsToDelete.push(ch.fileId);
        if (folderMap.has(ch.fileId) && ch.fileId !== rootFolderId) {
          folderMap.delete(ch.fileId);
          db.prepare('DELETE FROM subfolders WHERE user_id = ? AND id = ?').run(userId, ch.fileId);
        }
        continue;
      }

      const parentId = file.parents?.[0];
      const parentFolder = parentId ? folderMap.get(parentId) : undefined;

      if (file.mimeType === 'application/vnd.google-apps.folder') {
        if (parentFolder) {
          const fullPath = `${parentFolder.path} / ${file.name}`;
          folderMap.set(file.id, { id: file.id, name: file.name, parentId, path: fullPath });
          upsertFolder.run(userId, file.id, file.name, parentId ?? null, fullPath, job.id);
        } else if (folderMap.has(file.id) && file.id !== rootFolderId) {
          // Folder moved outside root tree
          folderMap.delete(file.id);
          db.prepare('DELETE FROM subfolders WHERE user_id = ? AND id = ?').run(userId, file.id);
          db.prepare('DELETE FROM videos WHERE user_id = ? AND folder_id = ?').run(userId, file.id);
        }
        continue;
      }

      if (typeof file.mimeType === 'string' && file.mimeType.startsWith('video/')) {
        if (parentFolder) {
          videosToUpsert.push({
            file,
            folderId: parentFolder.id,
            folderName: parentFolder.name,
            folderPath: parentFolder.path,
          });
        } else {
          // Video moved out of tracked root folder tree
          idsToDelete.push(file.id);
        }
      }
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
      upsertVideoAndPipelineBatch(userId, job.id, videosToUpsert);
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

  updateJob(job.id, {
    status: 'completed',
    phase: 'completed',
    finished_at: Math.floor(Date.now() / 1000),
  });
}

async function processQueue() {
  while (runningCount < MAX_CONCURRENT_JOBS && jobQueue.length > 0) {
    const jobId = jobQueue.shift()!;
    const job = db.prepare('SELECT * FROM scan_jobs WHERE id = ?').get(jobId) as ScanJobRow | undefined;
    if (!job || job.status === 'cancelled' || job.status === 'completed') continue;

    runningCount += 1;
    const controller = new AbortController();
    activeControllers.set(job.user_id, controller);

    updateJob(job.id, { status: 'running', phase: 'starting', error_message: null });

    (async () => {
      try {
        // Ensure valid token upfront before scanning
        await getValidDriveAccessToken(job.user_id);

        if (job.mode === 'incremental') {
          await runIncrementalScan(job, controller.signal);
        } else {
          await runFullScan(job, controller.signal);
        }

        logger.info('Background drive scan completed', {
          jobId: job.id,
          userId: job.user_id,
          mode: job.mode,
        });
      } catch (err: any) {
        const isCancelled = controller.signal.aborted || err?.message === 'AbortError';
        updateJob(job.id, {
          status: isCancelled ? 'cancelled' : 'failed',
          phase: isCancelled ? 'cancelled' : 'failed',
          error_message: isCancelled ? 'Cancelado pelo usuário' : err?.message || 'Erro desconhecido na indexação',
          finished_at: Math.floor(Date.now() / 1000),
        });
        logger.warn('Background drive scan ended with non-completed status', {
          jobId: job.id,
          userId: job.user_id,
          cancelled: isCancelled,
          error: err?.message,
        });
      } finally {
        activeControllers.delete(job.user_id);
        runningCount -= 1;
        processQueue();
      }
    })();
  }
}

export function startScanJob(
  userId: string,
  rootFolderId: string,
  rootFolderName = 'FUNDOS',
  forceFull = false,
): ScanJobRow {
  const existing = db
    .prepare(
      `SELECT * FROM scan_jobs
       WHERE user_id = ? AND status IN ('queued', 'running')
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(userId) as ScanJobRow | undefined;

  if (existing) {
    return existing;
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
  jobQueue.push(id);
  processQueue();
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
  const controller = activeControllers.get(userId);
  if (controller) {
    controller.abort();
  }

  const info = db
    .prepare(
      `UPDATE scan_jobs
       SET status = 'cancelled', phase = 'cancelled', finished_at = unixepoch(), updated_at = unixepoch()
       WHERE user_id = ? AND status IN ('queued', 'running')`,
    )
    .run(userId);

  return info.changes > 0;
}

export function recoverInterruptedScanJobs() {
  const interrupted = db
    .prepare(
      `SELECT id FROM scan_jobs
       WHERE status IN ('queued', 'running')
       ORDER BY started_at ASC`,
    )
    .all() as Array<{ id: string }>;

  if (interrupted.length === 0) return;

  db.prepare(
    `UPDATE scan_jobs
     SET status = 'queued', phase = 'recovering', updated_at = unixepoch()
     WHERE status IN ('queued', 'running')`,
  ).run();

  for (const row of interrupted) {
    if (!jobQueue.includes(row.id)) {
      jobQueue.push(row.id);
    }
  }

  logger.info('Recovered interrupted scan jobs on startup', { count: interrupted.length });
  processQueue();
}
