import { Router } from 'express';
import { db } from '../database/db.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { formatBytes, formatDuration } from '../database/mappers.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/stats — aggregated catalog statistics calculated directly in SQLite
router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(size_bytes), 0) AS total_bytes,
         COALESCE(SUM(duration_seconds), 0) AS total_seconds,
         COALESCE(SUM(CASE WHEN is_ultrawide = 1 THEN 1 ELSE 0 END), 0) AS ultrawide,
         COALESCE(SUM(CASE WHEN is_4k = 1 THEN 1 ELSE 0 END), 0) AS uhd_4k,
         COALESCE(SUM(CASE WHEN is_1440p = 1 THEN 1 ELSE 0 END), 0) AS qhd,
         COALESCE(SUM(CASE WHEN is_1080p = 1 THEN 1 ELSE 0 END), 0) AS fhd,
         COALESCE(SUM(CASE WHEN is_720p = 1 THEN 1 ELSE 0 END), 0) AS hd,
         COALESCE(SUM(CASE WHEN is_vertical = 1 THEN 1 ELSE 0 END), 0) AS vertical
       FROM videos
       WHERE user_id = ?`,
    )
    .get(sub) as any;

  const totalBytes = Number(row.total_bytes || 0);
  const totalSeconds = Number(row.total_seconds || 0);

  const formatsRows = db
    .prepare(
      `SELECT
         COALESCE(format_key, formato_resolucao, '1080P') AS formato,
         COUNT(*) AS count
       FROM videos
       WHERE user_id = ?
       GROUP BY COALESCE(format_key, formato_resolucao, '1080P')
       ORDER BY count DESC`,
    )
    .all(sub) as Array<{ formato: string; count: number }>;

  const topNamesRows = db
    .prepare(
      `SELECT
         nome_principal,
         COUNT(*) AS count
       FROM videos
       WHERE user_id = ? AND nome_principal IS NOT NULL AND nome_principal != ''
       GROUP BY nome_principal
       ORDER BY count DESC
       LIMIT 16`,
    )
    .all(sub) as Array<{ nome_principal: string; count: number }>;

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
