import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { mapVideo } from '../mappers.js';
import type { DriveVideo } from '../types.js';

const router = Router();
router.use(requireAuth);

// GET /api/duplicates — detects duplicates based on normalized name and duration
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const groupRows = db
    .prepare(
      `SELECT
         LOWER(
           REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(name, ' 4K', ''), ' 1080p', ''), ' 720p', ''), ' 1440p', ''), ' UHD', '')
         ) AS norm_name,
         ROUND(duration_seconds) AS dur,
         GROUP_CONCAT(id) AS ids,
         COUNT(*) AS copies
       FROM videos
       WHERE user_id = ?
       GROUP BY norm_name, dur
       HAVING copies > 1
       ORDER BY copies DESC`,
    )
    .all(sub) as { norm_name: string; dur: number; ids: string; copies: number }[];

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
