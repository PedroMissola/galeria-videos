import { Router } from 'express';
import { db } from '../database/db.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { mapVideo } from '../database/mappers.js';
import type { DriveVideo } from '../types/index.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/duplicates — detects duplicates based on normalized name and duration
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const groupRows = db
    .prepare(
      `SELECT
         COALESCE(
           NULLIF(md5_checksum, ''),
           LOWER(
             REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(name, ' 4K', ''), ' 1080p', ''), ' 720p', ''), ' 1440p', ''), ' UHD', '')
           ) || '|' || CAST(ROUND(duration_seconds) AS TEXT)
         ) AS dup_key,
         MIN(name) AS norm_name,
         GROUP_CONCAT(id) AS ids,
         COUNT(*) AS copies
       FROM videos
       WHERE user_id = ?
       GROUP BY dup_key
       HAVING copies > 1
       ORDER BY copies DESC`,
    )
    .all(sub) as { dup_key: string; norm_name: string; ids: string; copies: number }[];

  const result: Array<{
    canonical: DriveVideo;
    duplicates: DriveVideo[];
    wastedBytes: number;
    normName: string;
  }> = [];

  for (const group of groupRows) {
    const idList = group.ids.split(',');
    const placeholders = idList.map(() => '?').join(',');
    const vRows = db
      .prepare(
        `SELECT * FROM videos
         WHERE user_id = ? AND id IN (${placeholders})
         ORDER BY size_bytes DESC`,
      )
      .all(sub, ...idList) as any[];

    if (vRows.length <= 1) continue;

    const mapped = vRows.map(mapVideo);
    // Highest quality/size is canonical, remaining are duplicates
    const [canonical, ...duplicates] = mapped;
    const wastedBytes = duplicates.reduce((acc, d) => acc + (d.sizeBytes || 0), 0);

    result.push({
      canonical,
      duplicates,
      wastedBytes,
      normName: group.norm_name,
    });
  }

  res.json({
    totalDuplicateGroups: result.length,
    groups: result,
  });
});

export default router;
