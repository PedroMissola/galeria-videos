import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { mapVideo } from '../mappers.js';
import { processSingleVideo, persistVideoPipelineEntities } from '../services/videoPipeline.js';

const router = Router();
router.use(requireAuth);

// GET /api/cache — full snapshot for the user
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const root = db
    .prepare('SELECT * FROM root_folders WHERE user_id = ? LIMIT 1')
    .get(sub) as any;

  const subfolders = db
    .prepare('SELECT * FROM subfolders WHERE user_id = ?')
    .all(sub) as any[];

  const videos = db
    .prepare('SELECT * FROM videos WHERE user_id = ?')
    .all(sub) as any[];

  const lastSync = db
    .prepare('SELECT MAX(cached_at) AS t FROM videos WHERE user_id = ?')
    .get(sub) as { t: number | null };

  res.json({
    rootFolder: root
      ? { id: root.id, name: root.name, parentId: root.parent_id, path: root.path }
      : null,
    subfolders: subfolders.map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parent_id,
      path: f.path,
      videoCount: f.video_count,
    })),
    videos: videos.map(mapVideo),
    lastSyncTime: lastSync.t ? lastSync.t * 1000 : null,
  });
});

// POST /api/cache — replaces the user's snapshot atomically
router.post('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const { rootFolder, subfolders, videos } = req.body ?? {};

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM videos       WHERE user_id = ?').run(sub);
    db.prepare('DELETE FROM subfolders   WHERE user_id = ?').run(sub);
    db.prepare('DELETE FROM root_folders WHERE user_id = ?').run(sub);

    if (rootFolder) {
      db.prepare(
        `INSERT INTO root_folders (user_id, id, name, parent_id, path)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(sub, rootFolder.id, rootFolder.name, rootFolder.parentId ?? null, rootFolder.path);
    }

    const insFolder = db.prepare(
      `INSERT INTO subfolders (user_id, id, name, parent_id, path, video_count)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const f of subfolders ?? []) {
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

    const videoList = videos ?? [];
    const pipelineEntities = videoList.map((v: any) =>
      processSingleVideo(v.name, { id: v.id, userId: sub }),
    );

    for (let i = 0; i < videoList.length; i++) {
      const v = videoList[i];
      const p = pipelineEntities[i];

      insVideo.run(
        sub, v.id, v.name, v.mimeType, v.sizeBytes ?? 0,
        v.createdTime ?? null, v.modifiedTime ?? null,
        v.thumbnailLink ?? null, v.webViewLink ?? null, v.webContentLink ?? null,
        v.width ?? 0, v.height ?? 0, v.durationSeconds ?? 0,
        v.folderId ?? null, v.folderName ?? null, v.folderPath ?? null,
        v.resolutionLabel ?? null, v.aspectRatioLabel ?? null,
        v.isUltrawide ? 1 : 0, v.is4K ? 1 : 0, v.is1440p ? 1 : 0,
        v.is1080p ? 1 : 0, v.is720p ? 1 : 0, v.isVertical ? 1 : 0,
        p.nomePrincipal,
        p.formatoResolucao,
        JSON.stringify(p.tagsExtraidas),
        p.categoriaAgrupamento,
        p.extensao,
      );
    }
  });

  tx();

  if (videos && videos.length > 0) {
    try {
      const pipelineEntities = videos.map((v: any) =>
        processSingleVideo(v.name, { id: v.id, userId: sub }),
      );
      persistVideoPipelineEntities(sub, pipelineEntities);
    } catch {
      // Non-blocking
    }
  }

  res.json({ ok: true });
});

export default router;