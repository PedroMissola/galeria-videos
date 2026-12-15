import { Router } from 'express';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { mapVideo } from '../database/mappers.js';
import type { DriveVideo } from '../types/index.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/duplicates — detects duplicates using indexed v_user_duplicates view (single batch fetch, zero N+1)
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const result = ioCoordinator.dbRead('api:duplicates', (conn, stmt) => {
    const groupRows = stmt(
      `SELECT dup_signature, norm_name, copies, wasted_bytes
       FROM v_user_duplicates
       WHERE user_id = ?
       ORDER BY wasted_bytes DESC, copies DESC
       LIMIT 200`,
    ).all(sub) as Array<{
      dup_signature: string;
      norm_name: string;
      copies: number;
      wasted_bytes: number;
    }>;

    if (groupRows.length === 0) return [];

    const sigs = groupRows.map((g) => g.dup_signature);
    const placeholders = sigs.map(() => '?').join(',');
    const allRows = conn
      .prepare(
        `SELECT * FROM videos
         WHERE user_id = ? AND dup_signature IN (${placeholders})
         ORDER BY size_bytes DESC`,
      )
      .all(sub, ...sigs) as any[];

    const bySig = new Map<string, any[]>();
    for (const row of allRows) {
      const sig = String(row.dup_signature || '');
      let list = bySig.get(sig);
      if (!list) {
        list = [];
        bySig.set(sig, list);
      }
      list.push(row);
    }

    const groups: Array<{
      canonical: DriveVideo;
      duplicates: DriveVideo[];
      wastedBytes: number;
      normName: string;
    }> = [];

    for (const group of groupRows) {
      const vRows = bySig.get(group.dup_signature);
      if (!vRows || vRows.length <= 1) continue;

      const mapped = vRows.map(mapVideo);
      const [canonical, ...duplicates] = mapped;
      const wastedBytes = duplicates.reduce((acc, d) => acc + (d.sizeBytes || 0), 0);

      groups.push({
        canonical,
        duplicates,
        wastedBytes,
        normName: group.norm_name,
      });
    }

    return groups;
  });

  res.json({
    totalDuplicateGroups: result.length,
    groups: result,
  });
});

export default router;
