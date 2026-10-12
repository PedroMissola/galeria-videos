import { db } from '../db.js';
import { logger } from '../logger.js';
import type { DriveFolder, DriveVideo } from '../types.js';
import { processSingleVideo, persistVideoPipelineEntities } from './videoPipeline.js';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';

// Compute resolution and aspect ratio attributes
export function computeVideoSpecs(
  file: {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    createdTime?: string;
    modifiedTime?: string;
    thumbnailLink?: string;
    webViewLink?: string;
    webContentLink?: string;
    iconLink?: string;
    videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string | number };
    parents?: string[];
  },
  folderMap: Map<string, DriveFolder>,
): DriveVideo {
  const sizeBytes = parseInt(file.size || '0', 10);
  const meta = file.videoMediaMetadata || {};
  let width = meta.width || 0;
  let height = meta.height || 0;
  const durationMillis =
    typeof meta.durationMillis === 'string'
      ? parseInt(meta.durationMillis, 10)
      : meta.durationMillis || 0;
  const durationSeconds = durationMillis > 0 ? durationMillis / 1000 : 0;

  const lowerName = file.name.toLowerCase();

  // Deduce from name if metadata width/height is missing
  if (width === 0 || height === 0) {
    if (lowerName.includes('3440x1440')) {
      width = 3440;
      height = 1440;
    } else if (lowerName.includes('5120x1440')) {
      width = 5120;
      height = 1440;
    } else if (lowerName.includes('2560x1080')) {
      width = 2560;
      height = 1080;
    } else if (
      lowerName.includes('3840x2160') ||
      lowerName.includes('4k') ||
      lowerName.includes('2160p') ||
      lowerName.includes('uhd')
    ) {
      width = 3840;
      height = 2160;
    } else if (
      lowerName.includes('2560x1440') ||
      lowerName.includes('1440p') ||
      lowerName.includes('2k') ||
      lowerName.includes('qhd')
    ) {
      width = 2560;
      height = 1440;
    } else if (
      lowerName.includes('1920x1080') ||
      lowerName.includes('1080p') ||
      lowerName.includes('fhd')
    ) {
      width = 1920;
      height = 1080;
    } else if (
      lowerName.includes('1280x720') ||
      lowerName.includes('720p') ||
      lowerName.includes('hd')
    ) {
      width = 1280;
      height = 720;
    }
  }

  const aspectRatio = height > 0 ? width / height : 1.777;

  const isUltrawideByName =
    lowerName.includes('ultrawide') ||
    lowerName.includes('ultra-wide') ||
    lowerName.includes('21:9') ||
    lowerName.includes('21-9') ||
    lowerName.includes('32:9') ||
    lowerName.includes('32-9') ||
    lowerName.includes('3440x1440') ||
    lowerName.includes('5120x1440') ||
    lowerName.includes('2560x1080');

  const isUltrawide = isUltrawideByName || (width > 0 && height > 0 && aspectRatio >= 2.05);

  const is4KByName =
    lowerName.includes('4k') ||
    lowerName.includes('uhd') ||
    lowerName.includes('2160p') ||
    lowerName.includes('3840x2160');

  const is4K = is4KByName || (width >= 3600 && !isUltrawide) || height >= 2000;

  const is1440pByName =
    lowerName.includes('1440p') ||
    lowerName.includes('2k') ||
    lowerName.includes('qhd') ||
    lowerName.includes('2560x1440');

  const is1440p =
    !is4K &&
    (is1440pByName ||
      (height >= 1350 && height < 2000) ||
      (width >= 2400 && width < 3600 && !isUltrawide));

  const is1080pByName =
    lowerName.includes('1080p') ||
    lowerName.includes('fhd') ||
    lowerName.includes('1920x1080');

  const is1080p =
    !is4K &&
    !is1440p &&
    (is1080pByName ||
      (height >= 1000 && height < 1350) ||
      (width >= 1800 && width < 2400 && !isUltrawide));

  const is720pByName =
    lowerName.includes('720p') || lowerName.includes('1280x720');

  const is720p =
    !is4K &&
    !is1440p &&
    !is1080p &&
    (is720pByName ||
      (height >= 680 && height < 1000) ||
      (width >= 1200 && width < 1900 && !isUltrawide));

  // 9:16 Vertical, 1:1 Quadrado, 4:3 Standard & Ultrawide detection
  const isVerticalByName =
    lowerName.includes('9-16') ||
    lowerName.includes('9_16') ||
    lowerName.includes('9x16') ||
    lowerName.includes('vertical') ||
    lowerName.includes('portrait') ||
    lowerName.includes('shorts') ||
    lowerName.includes('reels') ||
    lowerName.includes('tiktok') ||
    lowerName.includes('1080x1920');

  const isSquareByName =
    lowerName.includes('1-1') ||
    lowerName.includes('1_1') ||
    lowerName.includes('1x1') ||
    lowerName.includes('quadrado') ||
    lowerName.includes('square') ||
    lowerName.includes('1080x1080');

  const is4_3ByName =
    lowerName.includes('4-3') ||
    lowerName.includes('4_3') ||
    lowerName.includes('4x3') ||
    lowerName.includes('1440x1080') ||
    lowerName.includes('standard');

  const isVertical = isVerticalByName || (width > 0 && height > 0 && aspectRatio <= 0.85);
  const isSquare = isSquareByName || (width > 0 && height > 0 && Math.abs(aspectRatio - 1.0) < 0.12 && !isVertical);
  const is4_3 = is4_3ByName || (width > 0 && height > 0 && Math.abs(aspectRatio - 1.333) < 0.12 && !isVertical && !isSquare);

  let resolutionLabel = 'HD';
  if (isVertical) {
    if (height >= 2000) resolutionLabel = '4K Vertical (9:16)';
    else if (height >= 1400) resolutionLabel = '1080p Vertical (9:16)';
    else if (height >= 1000) resolutionLabel = '720p Vertical (9:16)';
    else resolutionLabel = 'Vertical (9:16)';
  } else if (isSquare) {
    if (width >= 1000) resolutionLabel = '1080p Quadrado (1:1)';
    else resolutionLabel = 'Quadrado (1:1)';
  } else if (is4_3) {
    if (height >= 1000) resolutionLabel = '1080p (4:3)';
    else if (height >= 700) resolutionLabel = '720p (4:3)';
    else resolutionLabel = 'Standard (4:3)';
  } else if (is4K) resolutionLabel = '4K UHD';
  else if (is1440p) resolutionLabel = '1440p 2K';
  else if (is1080p) resolutionLabel = '1080p FHD';
  else if (is720p) resolutionLabel = '720p HD';
  else if (width > 0 && height > 0) resolutionLabel = `${width}x${height}`;

  let aspectRatioLabel = '16:9 Widescreen';
  if (isVertical) {
    aspectRatioLabel = '9:16 Vertical';
  } else if (isSquare) {
    aspectRatioLabel = '1:1 Quadrado';
  } else if (is4_3) {
    aspectRatioLabel = '4:3 Standard';
  } else if (isUltrawide) {
    aspectRatioLabel = aspectRatio >= 3.2 ? '32:9 Super Ultra' : '21:9 Ultrawide';
  } else if (width > 0 && height > 0 && Math.abs(aspectRatio - 1.777) < 0.25) {
    aspectRatioLabel = '16:9 Widescreen';
  }

  const parentId = file.parents && file.parents[0];
  const folder = parentId ? folderMap.get(parentId) : undefined;
  const folderName = folder ? folder.name : 'FUNDOS';
  const folderPath = folder ? folder.path : 'FUNDOS';

  return {
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes,
    createdTime: file.createdTime,
    modifiedTime: file.modifiedTime,
    thumbnailLink: file.thumbnailLink,
    webViewLink: file.webViewLink,
    webContentLink: file.webContentLink,
    iconLink: file.iconLink,
    videoMediaMetadata: file.videoMediaMetadata,
    parents: file.parents,
    width,
    height,
    aspectRatio,
    aspectRatioLabel,
    resolutionLabel,
    isUltrawide,
    is4K,
    is1440p,
    is1080p,
    is720p,
    isVertical,
    durationSeconds,
    durationFormatted: '',
    sizeFormatted: '',
    folderId: parentId,
    folderName,
    folderPath,
  };
}

// Concurrency pool runner (limited to maxWorkers parallel operations)
async function poolAll<T, R>(
  items: T[],
  maxWorkers: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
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

export async function scanDriveFolderDelegated(
  sub: string,
  accessToken: string,
  rootFolderId: string,
  signal?: AbortSignal,
) {
  const startTime = Date.now();
  logger.info('Starting delegated drive scan', { sub, rootFolderId });

  if (signal?.aborted) {
    throw new Error('AbortError: Scan aborted by timeout');
  }

  // 1. Fetch root folder info
  const rootMetaRes = await fetch(
    `${DRIVE_API_BASE}/files/${rootFolderId}?fields=id,name,parents&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal },
  );

  let rootFolderName = 'FUNDOS';
  let rootParentId: string | undefined = undefined;
  if (rootMetaRes.ok) {
    const meta = (await rootMetaRes.json()) as { name?: string; parents?: string[] };
    if (meta.name) rootFolderName = meta.name;
    if (meta.parents && meta.parents[0]) rootParentId = meta.parents[0];
  }

  const folderMap = new Map<string, DriveFolder>();
  const rootFolder: DriveFolder = {
    id: rootFolderId,
    name: rootFolderName,
    parentId: rootParentId,
    path: rootFolderName,
  };
  folderMap.set(rootFolderId, rootFolder);

  // 2. Discover all subfolders recursively
  let queue: string[] = [rootFolderId];
  while (queue.length > 0) {
    const currentBatch = queue.splice(0, 15);
    const parentQueries = currentBatch.map((id) => `'${id}' in parents`).join(' or ');
    const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and (${parentQueries})`;

    let hasNextPage = true;
    let pageToken: string | undefined = undefined;

    while (hasNextPage) {
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
        query,
      )}&fields=nextPageToken,files(id,name,parents)&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`;

      if (signal?.aborted) {
        throw new Error('AbortError: Scan aborted by timeout');
      }

      const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal });
      if (!res.ok) {
        logger.warn('Failed listing subfolder batch', { status: res.status });
        break;
      }

      const data = (await res.json()) as {
        files?: { id: string; name: string; parents?: string[] }[];
        nextPageToken?: string;
      };
      const files = data.files || [];

      for (const item of files) {
        const parentId = item.parents?.[0];
        const parentFolder = parentId ? folderMap.get(parentId) : undefined;
        const parentPath = parentFolder ? parentFolder.path : rootFolderName;
        const fullPath = `${parentPath} / ${item.name}`;

        if (!folderMap.has(item.id)) {
          folderMap.set(item.id, {
            id: item.id,
            name: item.name,
            parentId,
            path: fullPath,
          });
          queue.push(item.id);
        }
      }

      pageToken = data.nextPageToken;
      if (!pageToken) hasNextPage = false;
    }
  }

  // 3. Collect video files in chunks of folder IDs with 4 concurrent workers
  const folderIds = Array.from(folderMap.keys());
  const chunkSize = 15;
  const folderChunks: string[][] = [];
  for (let i = 0; i < folderIds.length; i += chunkSize) {
    folderChunks.push(folderIds.slice(i, i + chunkSize));
  }

  const folderVideoCounts = new Map<string, number>();

  const chunkResults = await poolAll(folderChunks, 4, async (chunk) => {
    const parentQueries = chunk.map((id) => `'${id}' in parents`).join(' or ');
    const query = `mimeType contains 'video/' and trashed = false and (${parentQueries})`;
    const chunkVideos: DriveVideo[] = [];

    let hasNextPage = true;
    let pageToken: string | undefined = undefined;

    while (hasNextPage) {
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const fields =
        'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,webViewLink,webContentLink,iconLink,videoMediaMetadata,parents)';
      const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
        query,
      )}&fields=${encodeURIComponent(
        fields,
      )}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`;

      if (signal?.aborted) {
        throw new Error('AbortError: Scan aborted by timeout');
      }

      const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal });
      if (!res.ok) {
        logger.warn('Failed fetching video chunk', { status: res.status });
        break;
      }

      const data = (await res.json()) as { files?: any[]; nextPageToken?: string };
      const files = data.files || [];

      for (const file of files) {
        const v = computeVideoSpecs(file, folderMap);
        chunkVideos.push(v);
        if (v.folderId) {
          folderVideoCounts.set(v.folderId, (folderVideoCounts.get(v.folderId) || 0) + 1);
        }
      }

      pageToken = data.nextPageToken;
      if (!pageToken) hasNextPage = false;
    }

    return chunkVideos;
  });

  const allVideos: DriveVideo[] = chunkResults.flat();
  const subfoldersList: DriveFolder[] = Array.from(folderMap.values()).map((f) => ({
    ...f,
    videoCount: folderVideoCounts.get(f.id) || 0,
  }));

  // 4. Save to SQLite atomically
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM videos       WHERE user_id = ?').run(sub);
    db.prepare('DELETE FROM subfolders   WHERE user_id = ?').run(sub);
    db.prepare('DELETE FROM root_folders WHERE user_id = ?').run(sub);

    db.prepare(
      `INSERT INTO root_folders (user_id, id, name, parent_id, path)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(sub, rootFolder.id, rootFolder.name, rootFolder.parentId ?? null, rootFolder.path);

    const insFolder = db.prepare(
      `INSERT INTO subfolders (user_id, id, name, parent_id, path, video_count)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const f of subfoldersList) {
      insFolder.run(sub, f.id, f.name, f.parentId ?? null, f.path, f.videoCount ?? 0);
    }

    const insVideo = db.prepare(
      `INSERT INTO videos (
         user_id, id, name, mime_type, size_bytes, created_time, modified_time,
         thumbnail_link, web_view_link, web_content_link, width, height,
         duration_seconds, folder_id, folder_name, folder_path,
         resolution_label, aspect_ratio_label,
         is_ultrawide, is_4k, is_1440p, is_1080p, is_720p, is_vertical,
         nome_principal, formato_resolucao, tags_extraidas, categoria_agrupamento, extensao
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const pipelineEntities = allVideos.map((v) =>
      processSingleVideo(v.name, { id: v.id, userId: sub }),
    );

    for (let i = 0; i < allVideos.length; i++) {
      const v = allVideos[i];
      const p = pipelineEntities[i];

      insVideo.run(
        sub,
        v.id,
        v.name,
        v.mimeType,
        v.sizeBytes ?? 0,
        v.createdTime ?? null,
        v.modifiedTime ?? null,
        v.thumbnailLink ?? null,
        v.webViewLink ?? null,
        v.webContentLink ?? null,
        v.width ?? 0,
        v.height ?? 0,
        v.durationSeconds ?? 0,
        v.folderId ?? null,
        v.folderName ?? null,
        v.folderPath ?? null,
        v.resolutionLabel ?? null,
        v.aspectRatioLabel ?? null,
        v.isUltrawide ? 1 : 0,
        v.is4K ? 1 : 0,
        v.is1440p ? 1 : 0,
        v.is1080p ? 1 : 0,
        v.is720p ? 1 : 0,
        v.isVertical ? 1 : 0,
        p.nomePrincipal,
        p.formatoResolucao,
        JSON.stringify(p.tagsExtraidas),
        p.categoriaAgrupamento,
        p.extensao,
      );
    }
  });

  tx();

  // Persist structured pipeline entities in video_pipeline_metadata table
  try {
    const pipelineEntities = allVideos.map((v) =>
      processSingleVideo(v.name, { id: v.id, userId: sub }),
    );
    persistVideoPipelineEntities(sub, pipelineEntities);
  } catch (err) {
    logger.warn('Failed to persist video pipeline metadata during scan:', { err: String(err) });
  }

  const durationMs = Date.now() - startTime;
  logger.info('Delegated scan completed successfully', {
    sub,
    videoCount: allVideos.length,
    folderCount: subfoldersList.length,
    durationMs,
  });

  return {
    ok: true,
    videoCount: allVideos.length,
    folderCount: subfoldersList.length,
    durationMs,
  };
}
