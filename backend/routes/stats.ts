import { Router } from 'express';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { formatBytes, formatDuration } from '../database/mappers.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/stats — O(1) catalog summary + indexed views via readDb
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const { row, formatsRows, topNamesRows } = ioCoordinator.dbRead('api:stats', (_conn, stmt) => {
    const summaryRow = stmt(
      `SELECT
         COALESCE(total_videos, 0) AS total,
         COALESCE(total_bytes, 0) AS total_bytes,
         COALESCE(total_seconds, 0) AS total_seconds,
         COALESCE(count_ultrawide, 0) AS ultrawide,
         COALESCE(count_4k, 0) AS uhd_4k,
         COALESCE(count_1440p, 0) AS qhd,
         COALESCE(count_1080p, 0) AS fhd,
         COALESCE(count_720p, 0) AS hd,
         COALESCE(count_vertical, 0) AS vertical
       FROM v_user_catalog_summary
       WHERE user_id = ?
       LIMIT 1`,
    ).get(sub) as any;

    const formats = stmt(
      `SELECT format_key AS formato, video_count AS count
       FROM v_user_format_distribution
       WHERE user_id = ?
       ORDER BY count DESC`,
    ).all(sub) as Array<{ formato: string; count: number }>;

    const topNames = stmt(
      `SELECT theme AS nome_principal, video_count AS count
       FROM v_user_top_themes
       WHERE user_id = ?
       ORDER BY count DESC
       LIMIT 16`,
    ).all(sub) as Array<{ nome_principal: string; count: number }>;

    return { row: summaryRow ?? {}, formatsRows: formats, topNamesRows: topNames };
  });

  const totalBytes = Number(row.total_bytes || 0);
  const totalSeconds = Number(row.total_seconds || 0);

  const formatsMap: Record<string, number> = {};
  for (const f of formatsRows) {
    formatsMap[f.formato] = f.count;
  }

  res.json({
    total: Number(row.total || 0),
    totalBytes,
    totalSizeFormatted: formatBytes(totalBytes),
    totalSeconds,
    totalDurationFormatted: formatDuration(totalSeconds),
    // Formatos oficiais do novo Pipeline
    pipelineFormats: formatsMap,
    // Nomes mais recorrentes do novo Pipeline
    topNames: topNamesRows.map((r) => ({ name: r.nome_principal, count: r.count })),
    // Categorias legadas para compatibilidade
    categories: {
      '1080P': formatsMap['1080P'] || Number(row.fhd || 0),
      '4K': formatsMap['4K'] || Number(row.uhd_4k || 0),
      ULTRAWIDE: formatsMap['ULTRAWIDE'] || Number(row.ultrawide || 0),
      SUPER_ULTRAWIDE: formatsMap['SUPER_ULTRAWIDE'] || 0,
      TRIPLE_ULTRAWIDE: formatsMap['TRIPLE_ULTRAWIDE'] || 0,
      ultrawide: Number(row.ultrawide || 0),
      uhd_4k: Number(row.uhd_4k || 0),
      qhd: Number(row.qhd || 0),
      fhd: Number(row.fhd || 0),
      hd: Number(row.hd || 0),
      vertical: Number(row.vertical || 0),
    },
  });
});

export default router;
