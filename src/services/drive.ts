import { DriveFolder, DriveVideo, ResolutionCategory, SortOption } from '../types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';

// Helper for formatting file size
export function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

// Helper for formatting duration
export function formatDuration(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hours = Math.floor(mins / 60);
  if (hours > 0) {
    const remMins = mins % 60;
    return `${hours}:${remMins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

// Clean and enhance thumbnail URL for high resolution display with WebP optimization and caching
const thumbCache = new Map<string, string>();

export function getOptimizedThumbnail(thumbnailUrl?: string, width = 800): string | undefined {
  if (!thumbnailUrl) return undefined;
  const cacheKey = `${thumbnailUrl}_${width}`;
  if (thumbCache.has(cacheKey)) {
    return thumbCache.get(cacheKey);
  }

  const height = Math.round(width * 0.5625);
  // Strip existing resize parameters and append high-performance WebP (-rw-nu) params
  const base = thumbnailUrl.replace(/=[swh]\d+.*$/, '');
  const optimized = `${base}=w${width}-h${height}-rw-nu`;
  thumbCache.set(cacheKey, optimized);
  return optimized;
}

/**
 * Downloads the 100% original, lossless, uncompressed video file directly from Google Drive API.
 * Uses the alt=media endpoint to get the exact binary bit-for-bit without any transcoding or compression.
 */
export async function downloadOriginalLosslessFile(
  video: DriveVideo,
  accessToken?: string | null,
  onProgress?: (percent: number, loadedBytes: number, totalBytes: number) => void
): Promise<void> {
  // If we have an access token, perform direct API stream download with Bearer auth
  if (accessToken) {
    try {
      const response = await fetch(`https://www.googleapis.com/drive/v3/files/${video.id}?alt=media`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: '*/*',
        },
      });

      if (!response.ok) {
        throw new Error(`Erro na API (${response.status}): ${response.statusText}`);
      }

      const contentLength = response.headers.get('content-length');
      const totalBytes = contentLength ? parseInt(contentLength, 10) : video.sizeBytes || 0;

      // Method A: If browser supports File System Access API (window.showSaveFilePicker),
      // we can stream chunks directly to disk with ZERO browser RAM buffer memory!
      if ('showSaveFilePicker' in window && response.body) {
        try {
          // Suggested name sanitized
          const suggestedName = video.name.replace(/[/\\?%*:|"<>]/g, '_');
          // @ts-expect-error - File System Access API
          const fileHandle = await window.showSaveFilePicker({
            suggestedName,
            types: [
              {
                description: 'Arquivo de Vídeo Original',
                accept: { [video.mimeType || 'video/mp4']: ['.' + (video.name.split('.').pop() || 'mp4')] },
              },
            ],
          });

          const writableStream = await fileHandle.createWritable();
          const reader = response.body.getReader();
          let received = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              await writableStream.write(value);
              received += value.length;
              if (onProgress) {
                const percent = totalBytes > 0 ? Math.min(100, Math.round((received / totalBytes) * 100)) : 100;
                onProgress(percent, received, totalBytes);
              }
            }
          }

          await writableStream.close();
          return;
        } catch (pickerErr: any) {
          // If user aborted/cancelled the picker, don't crash
          if (pickerErr?.name === 'AbortError') {
            return;
          }
          console.warn('Fallback do File System Access para download Blob:', pickerErr);
        }
      }

      // Method B: Stream into Blob and trigger browser download with delayed revocation
      let blob: Blob;

      if (response.body && totalBytes > 0) {
        const reader = response.body.getReader();
        const chunks: BlobPart[] = [];
        let received = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.length;
            if (onProgress) {
              const percent = totalBytes > 0 ? Math.min(100, Math.round((received / totalBytes) * 100)) : 100;
              onProgress(percent, received, totalBytes);
            }
          }
        }

        blob = new Blob(chunks, { type: video.mimeType || 'video/mp4' });
      } else {
        blob = await response.blob();
      }

      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = video.name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();

      // IMPORTANT: Keep blobUrl active for 60 seconds to allow the browser to complete
      // writing the file to disk before revoking it!
      setTimeout(() => {
        try {
          window.URL.revokeObjectURL(blobUrl);
          if (document.body.contains(a)) {
            document.body.removeChild(a);
          }
        } catch {}
      }, 60000);

      return;
    } catch (apiErr) {
      console.warn('Tentando download direto do Google Drive:', apiErr);
    }
  }

  // Fallback: Direct Google Drive original bit-for-bit file download URL
  // (bypasses browser video preview transcoding and serves the exact binary)
  const downloadUrl = video.webContentLink ||
    `https://drive.usercontent.google.com/download?id=${video.id}&export=download&authuser=0`;
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = video.name;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      if (document.body.contains(a)) document.body.removeChild(a);
    } catch {}
  }, 1000);
}

// Parse resolution and aspect ratio attributes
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
  folderMap: Map<string, DriveFolder>
): DriveVideo {
  const sizeBytes = parseInt(file.size || '0', 10);
  const meta = file.videoMediaMetadata || {};
  let width = meta.width || 0;
  let height = meta.height || 0;
  const durationMillis = typeof meta.durationMillis === 'string'
    ? parseInt(meta.durationMillis, 10)
    : (meta.durationMillis || 0);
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
    } else if (lowerName.includes('3840x2160') || lowerName.includes('4k') || lowerName.includes('2160p') || lowerName.includes('uhd')) {
      width = 3840;
      height = 2160;
    } else if (lowerName.includes('2560x1440') || lowerName.includes('1440p') || lowerName.includes('2k') || lowerName.includes('qhd')) {
      width = 2560;
      height = 1440;
    } else if (lowerName.includes('1920x1080') || lowerName.includes('1080p') || lowerName.includes('fhd')) {
      width = 1920;
      height = 1080;
    } else if (lowerName.includes('1280x720') || lowerName.includes('720p') || lowerName.includes('hd')) {
      width = 1280;
      height = 720;
    }
  }

  const aspectRatio = height > 0 ? width / height : 1.777;

  // Ultrawide check: 21:9 is ~2.333, 32:9 is ~3.555, aspect ratio >= 2.1
  const isUltrawideByName =
    lowerName.includes('ultrawide') ||
    lowerName.includes('ultra-wide') ||
    lowerName.includes('21:9') ||
    lowerName.includes('21-9') ||
    lowerName.includes('32:9') ||
    lowerName.includes('3440x1440') ||
    lowerName.includes('2560x1080') ||
    lowerName.includes('5120x1440');

  const isUltrawide = isUltrawideByName || (width > 0 && height > 0 && aspectRatio >= 2.1);

  // 4K check
  const is4KByName =
    lowerName.includes('4k') ||
    lowerName.includes('2160p') ||
    lowerName.includes('uhd') ||
    lowerName.includes('3840x2160') ||
    lowerName.includes('4096x2160');

  const is4K = is4KByName || width >= 3800 || height >= 2100;

  // 1440p check
  const is1440pByName =
    lowerName.includes('1440p') ||
    lowerName.includes('2k') ||
    lowerName.includes('qhd') ||
    lowerName.includes('2560x1440');

  const is1440p =
    !is4K &&
    (is1440pByName ||
      (height >= 1400 && height < 2100) ||
      (width >= 2500 && width < 3800 && !isUltrawide));

  // 1080p check
  const is1080pByName =
    lowerName.includes('1080p') ||
    lowerName.includes('fhd') ||
    lowerName.includes('fullhd') ||
    lowerName.includes('full hd') ||
    lowerName.includes('1920x1080');

  const is1080p =
    !is4K &&
    !is1440p &&
    (is1080pByName ||
      (height >= 1000 && height < 1400) ||
      (width >= 1900 && width < 2500 && !isUltrawide));

  // 720p check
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

  // Labels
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

  // Determine folder
  const parentId = file.parents && file.parents[0];
  const folder = parentId ? folderMap.get(parentId) : undefined;
  const folderName = folder ? folder.name : 'FUNDOS';
  const folderPath = folder ? folder.path : 'FUNDOS';

  return {
    ...file,
    sizeBytes,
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
    isSquare,
    is4_3,
    durationSeconds,
    durationFormatted: formatDuration(durationSeconds),
    sizeFormatted: formatBytes(sizeBytes),
    folderId: parentId,
    folderName,
    folderPath,
  };
}

// Find all candidate folders named FUNDOS (or search all matching folders)
export async function findFundosFolders(accessToken: string): Promise<DriveFolder[]> {
  const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and (name = 'FUNDOS' or name = 'Fundos' or name = 'fundos')`;
  const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
    query
  )}&fields=files(id,name,parents)&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`;

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Erro ao buscar pasta FUNDOS no Google Drive (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  const folders: DriveFolder[] = (data.files || []).map((f: { id: string; name: string; parents?: string[] }) => ({
    id: f.id,
    name: f.name,
    parentId: f.parents?.[0],
    path: f.name,
  }));

  return folders;
}

// Discover all subfolders recursively starting from root folder(s)
export async function listAllSubfolders(
  accessToken: string,
  rootFolderId: string,
  rootFolderName = 'FUNDOS',
  onProgress?: (count: number) => void
): Promise<Map<string, DriveFolder>> {
  const folderMap = new Map<string, DriveFolder>();
  folderMap.set(rootFolderId, {
    id: rootFolderId,
    name: rootFolderName,
    path: rootFolderName,
  });

  let queue: string[] = [rootFolderId];
  let totalDiscovered = 1;

  while (queue.length > 0) {
    // Process current queue in chunks of 15 to stay within query length limits
    const currentBatch = queue.splice(0, 15);
    const parentQueries = currentBatch.map((id) => `'${id}' in parents`).join(' or ');
    const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and (${parentQueries})`;

    let hasNextPage = true;
    let pageToken: string | undefined = undefined;

    while (hasNextPage) {
      const pageParam: string = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const url: string = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
        query
      )}&fields=nextPageToken,files(id,name,parents)&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`;

      const res: Response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!res.ok) {
        console.warn('Erro ao listar subpastas:', await res.text());
        break;
      }

      const data: { files?: { id: string; name: string; parents?: string[] }[]; nextPageToken?: string } = await res.json();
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
          totalDiscovered++;
          if (onProgress) onProgress(totalDiscovered);
        }
      }

      pageToken = data.nextPageToken;
      if (!pageToken) {
        hasNextPage = false;
      }
    }
  }

  return folderMap;
}

// Fetch all video files from all collected folder IDs
export async function fetchVideosFromFolders(
  accessToken: string,
  folderMap: Map<string, DriveFolder>,
  onProgress?: (loaded: number) => void
): Promise<DriveVideo[]> {
  const folderIds = Array.from(folderMap.keys());
  if (folderIds.length === 0) return [];

  const allVideos: DriveVideo[] = [];
  const chunkSize = 15;

  // Process folder IDs in batches
  for (let i = 0; i < folderIds.length; i += chunkSize) {
    const chunk = folderIds.slice(i, i + chunkSize);
    const parentQueries = chunk.map((id) => `'${id}' in parents`).join(' or ');
    const query = `mimeType contains 'video/' and trashed = false and (${parentQueries})`;

    let hasNextPage = true;
    let pageToken: string | undefined = undefined;

    while (hasNextPage) {
      const pageParam: string = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const fields =
        'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,webViewLink,webContentLink,iconLink,videoMediaMetadata,parents)';
      const url: string = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
        query
      )}&fields=${encodeURIComponent(
        fields
      )}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`;

      const res: Response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!res.ok) {
        console.warn('Erro ao carregar vídeos do lote:', await res.text());
        break;
      }

      const data: { files?: any[]; nextPageToken?: string } = await res.json();
      const files = data.files || [];

      for (const file of files) {
        const video = computeVideoSpecs(file, folderMap);
        allVideos.push(video);
      }

      if (onProgress) {
        onProgress(allVideos.length);
      }

      pageToken = data.nextPageToken;
      if (!pageToken) {
        hasNextPage = false;
      }
    }
  }

  // Count videos per folder
  for (const video of allVideos) {
    if (video.folderId && folderMap.has(video.folderId)) {
      const f = folderMap.get(video.folderId)!;
      f.videoCount = (f.videoCount || 0) + 1;
    }
  }

  return allVideos;
}

// Filter and sort videos
export function filterAndSortVideos(
  videos: DriveVideo[],
  searchQuery: string,
  resolution: ResolutionCategory,
  folderIdFilter: string,
  sortBy: SortOption,
  selectedTag?: string | null,
  showOnlyFavorites?: boolean,
  favoritesSet?: Set<string>
): DriveVideo[] {
  let filtered = [...videos];

  // 1. Text Search
  const query = searchQuery.trim().toLowerCase();
  if (query) {
    filtered = filtered.filter(
      (v) =>
        v.name.toLowerCase().includes(query) ||
        v.folderName.toLowerCase().includes(query) ||
        v.folderPath.toLowerCase().includes(query) ||
        v.resolutionLabel.toLowerCase().includes(query) ||
        v.aspectRatioLabel.toLowerCase().includes(query)
    );
  }

  // 2. Favorites Filter
  if (showOnlyFavorites && favoritesSet) {
    filtered = filtered.filter((v) => favoritesSet.has(v.id));
  }

  // 3. Dynamic Tag Filter (Frequent names / themes from Pipeline)
  if (selectedTag) {
    const tagLower = selectedTag.toLowerCase();
    filtered = filtered.filter((v) => {
      if (v.nomePrincipal && v.nomePrincipal.toLowerCase().includes(tagLower)) return true;
      if (v.tagsExtraidas && v.tagsExtraidas.some((t) => t.toLowerCase() === tagLower)) return true;
      if (v.categoriaAgrupamento && v.categoriaAgrupamento.toLowerCase().includes(tagLower)) return true;
      return v.name.toLowerCase().includes(tagLower);
    });
  }

  // 4. Resolution / Format Filter (Driven by Pipeline Formats)
  if (resolution !== 'all') {
    const resUpper = resolution.toUpperCase();
    filtered = filtered.filter((v) => {
      const vFormat = (v.formatoResolucao || '').toUpperCase();
      if (vFormat === resUpper) return true;

      // Pipeline format matching
      if (resUpper === '1080P' && (vFormat.startsWith('1080P') || (v.is1080p && !v.isVertical && !v.isSquare && !v.is4_3))) return true;
      if (resUpper === '4K' && (vFormat.startsWith('4K') || (v.is4K && !v.isVertical))) return true;
      if (resUpper === 'SUPER_ULTRAWIDE' && vFormat === 'SUPER_ULTRAWIDE') return true;
      if (resUpper === 'TRIPLE_ULTRAWIDE' && vFormat === 'TRIPLE_ULTRAWIDE') return true;
      if (resUpper === 'ULTRAWIDE' && (vFormat === 'ULTRAWIDE' || (v.isUltrawide && !vFormat.includes('SUPER') && !vFormat.includes('TRIPLE')))) return true;
      if (
        (resUpper === '9:16' || resolution === 'vertical') &&
        (v.isVertical || vFormat === '9:16' || vFormat === 'VERTICAL' || v.aspectRatioLabel?.includes('9:16'))
      ) {
        return true;
      }
      if (
        resUpper === '1:1' &&
        (v.isSquare || vFormat === '1:1' || vFormat === 'QUADRADO' || v.aspectRatioLabel?.includes('1:1'))
      ) {
        return true;
      }
      if (
        resUpper === '4:3' &&
        (v.is4_3 || vFormat === '4:3' || v.aspectRatioLabel?.includes('4:3'))
      ) {
        return true;
      }

      // Legacy fallback support
      if (resolution === 'ultrawide' && (v.isUltrawide || vFormat.includes('ULTRAWIDE'))) return true;
      if (resolution === '4k' && (v.is4K || vFormat.startsWith('4K'))) return true;
      if (resolution === '1440p' && v.is1440p) return true;
      if (resolution === '1080p' && (v.is1080p || vFormat.startsWith('1080P'))) return true;
      if (resolution === '720p' && v.is720p) return true;
      if (resolution === 'vertical' && v.isVertical) return true;

      return false;
    });
  }

  // 5. Folder Filter
  if (folderIdFilter && folderIdFilter !== 'all') {
    filtered = filtered.filter((v) => v.folderId === folderIdFilter);
  }

  // 6. Sorting
  filtered.sort((a, b) => {
    const getTime = (v: DriveVideo) => new Date(v.createdTime || v.modifiedTime || 0).getTime();
    const getResScore = (v: DriveVideo) => {
      // Base score is pixel count
      let score = v.width * v.height;
      // If ultrawide, boost slightly to rank higher in resolution sorts if comparable
      if (v.isUltrawide) score += 50000;
      return score;
    };

    switch (sortBy) {
      case 'upload-newest':
      case 'newest':
        return getTime(b) - getTime(a);
      case 'upload-oldest':
      case 'oldest':
        return getTime(a) - getTime(b);
      case 'name-asc':
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      case 'name-desc':
        return b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: 'base' });
      case 'resolution-desc':
        return getResScore(b) - getResScore(a);
      case 'resolution-asc':
        return getResScore(a) - getResScore(b);
      case 'size-desc':
        return b.sizeBytes - a.sizeBytes;
      case 'duration-desc':
        return b.durationSeconds - a.durationSeconds;
      default:
        return 0;
    }
  });

  return filtered;
}
