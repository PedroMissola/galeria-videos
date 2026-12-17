import { Router } from 'express';
import { db } from '../database/db.js';
import { authedMiddleware, requireAdmin, type AuthedRequest } from '../auth/auth.js';
import {
  classifyVideoMetadata,
} from '../services/videoClassifier.js';
import { classifyVideoSpecs } from '../services/taxonomy.js';
import { jobOrchestrator } from '../runtime/jobOrchestrator.js';
import {
  getPipelineSchedulerStatus,
  triggerManualPipelineEnhancement,
} from '../services/pipelineScheduler.js';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const router = Router();
router.use(...authedMiddleware);

/**
 * GET /api/pipeline/metadata
 * Retorna os metadados processados pelo pipeline para o usuário autenticado.
 */
router.get('/metadata', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const resolution = String(req.query.resolution || '').trim();
  const category = String(req.query.category || '').trim();
  const search = String(req.query.q || '').trim();
  const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : 50;
  const rawOffset = req.query.offset !== undefined ? Number(req.query.offset) : 0;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;

  let query = 'SELECT * FROM video_pipeline_metadata WHERE user_id = ?';
  const params: any[] = [sub];

  if (resolution) {
    query += ' AND formato_resolucao = ?';
    params.push(resolution);
  }

  if (category) {
    query += ' AND categoria_agrupamento = ?';
    params.push(category);
  }

  if (search) {
    query += ' AND (nome_principal LIKE ? OR nome_arquivo LIKE ? OR tags_extraidas LIKE ?)';
    const searchPattern = `%${search}%`;
    params.push(searchPattern, searchPattern, searchPattern);
  }

  query += ' ORDER BY processed_at DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  const rows = db.prepare(query).all(...params) as any[];

  const countQuery = `
    SELECT COUNT(*) as total FROM video_pipeline_metadata WHERE user_id = ?
    ${resolution ? 'AND formato_resolucao = ?' : ''}
    ${category ? 'AND categoria_agrupamento = ?' : ''}
    ${search ? 'AND (nome_principal LIKE ? OR nome_arquivo LIKE ? OR tags_extraidas LIKE ?)' : ''}
  `;
  const countParams: any[] = [sub];
  if (resolution) countParams.push(resolution);
  if (category) countParams.push(category);
  if (search) {
    const s = `%${search}%`;
    countParams.push(s, s, s);
  }
  const countResult = db.prepare(countQuery).get(...countParams) as { total: number };

  const parsed = rows.map((r) => ({
    userId: r.user_id,
    videoId: r.video_id,
    nomeArquivo: r.nome_arquivo,
    nomePrincipal: r.nome_principal,
    formatoResolucao: r.formato_resolucao,
    tagsExtraidas: safeJsonParse(r.tags_extraidas, []),
    tagsClassificadas: safeJsonParse(r.tags_classificadas, {}),
    categoriaAgrupamento: r.categoria_agrupamento,
    extensao: r.extensao,
    prefixo: r.prefixo,
    sufixo: r.sufixo,
    isRegexValid: Boolean(r.is_regex_valid),
    processedAt: r.processed_at,
  }));

  res.json({
    total: countResult?.total || 0,
    offset,
    limit,
    items: parsed,
  });
});

/**
 * POST /api/pipeline/process
 * Executa o pipeline para os vídeos do banco ou para uma lista de arquivos fornecida
 */
router.post('/process', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const { files } = req.body ?? {};

  if (files !== undefined) {
    if (!Array.isArray(files)) {
      return res.status(400).json({ error: 'Campo "files" deve ser um array.' });
    }
    if (files.length > 50) {
      return res.status(400).json({ error: 'Máximo de 50 arquivos por chamada.' });
    }

    const names: string[] = [];
    for (const f of files) {
      const name = typeof f === 'string' ? f : f && typeof f === 'object' ? (f as any).name : null;
      if (typeof name !== 'string' || !name.trim() || name.length > 500) {
        return res.status(400).json({ error: 'Todos os itens de "files" devem possuir nome válido.' });
      }
      names.push(name.trim());
    }

    if (names.length > 0) {
      const sample = names.map((name) => ({
        ...classifyVideoMetadata(name),
        formatoResolucao: classifyVideoSpecs(name).formatKey,
      }));

      return res.json({
        ok: true,
        processedCount: names.length,
        sample,
      });
    }
  }

  const job = jobOrchestrator.enqueue({
    userId: sub,
    type: 'semantic-classify',
    priority: 100,
  });
  res.status(202).json({
    ok: true,
    queued: true,
    job,
  });
});

/**
 * GET /api/pipeline/summary
 * Estatísticas consolidadas dos metadados processados
 */
router.get('/summary', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;

  const total = db
    .prepare('SELECT COUNT(*) as count FROM video_pipeline_metadata WHERE user_id = ?')
    .get(sub) as { count: number };

  const validRegex = db
    .prepare(
      'SELECT COUNT(*) as count FROM video_pipeline_metadata WHERE user_id = ? AND is_regex_valid = 1',
    )
    .get(sub) as { count: number };

  const resolutions = db
    .prepare(
      'SELECT formato_resolucao, COUNT(*) as count FROM video_pipeline_metadata WHERE user_id = ? GROUP BY formato_resolucao ORDER BY count DESC',
    )
    .all(sub) as Array<{ formato_resolucao: string; count: number }>;

  const clusters = db
    .prepare(
      'SELECT categoria_agrupamento, COUNT(*) as count FROM video_pipeline_metadata WHERE user_id = ? GROUP BY categoria_agrupamento ORDER BY count DESC LIMIT 20',
    )
    .all(sub) as Array<{ categoria_agrupamento: string; count: number }>;

  const topProjects = db
    .prepare(
      'SELECT nome_principal, COUNT(*) as count FROM video_pipeline_metadata WHERE user_id = ? GROUP BY nome_principal ORDER BY count DESC LIMIT 20',
    )
    .all(sub) as Array<{ nome_principal: string; count: number }>;

  res.json({
    totalProcessed: total?.count || 0,
    validRegexCount: validRegex?.count || 0,
    invalidRegexCount: (total?.count || 0) - (validRegex?.count || 0),
    resolutions,
    clusters,
    topProjects,
  });
});

/**
 * POST /api/pipeline/analyze
 * Analisa um nome de arquivo avulso (para inspeção e depuração em tempo real)
 */
router.post('/analyze', (req: AuthedRequest, res) => {
  const { filename } = req.body ?? {};
  if (!filename || typeof filename !== 'string') {
    return res.status(400).json({ error: 'Parâmetro filename é obrigatório' });
  }

  const result = {
    ...classifyVideoMetadata(filename),
    formatoResolucao: classifyVideoSpecs(filename).formatKey,
  };
  res.json(result);
});

/**
 * GET /api/pipeline/scheduler
 * Retorna o status do agendador noturno (próxima execução 00:00, tempo restante, histórico) (admin only)
 */
router.get('/scheduler', requireAdmin, (_req: AuthedRequest, res) => {
  const status = getPipelineSchedulerStatus();
  res.json(status);
});

/**
 * POST /api/pipeline/scheduler/run-now
 * Dispara uma execução manual do aprimoramento imediatamente sem precisar de terminal (admin only)
 */
router.post('/scheduler/run-now', requireAdmin, async (req: AuthedRequest, res) => {
  if (
    req.body !== undefined &&
    (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body))
  ) {
    return res.status(400).json({ error: 'Payload inválido: esperado objeto JSON.' });
  }
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const keys = Object.keys(raw);
  for (const k of keys) {
    if (k !== 'scope') {
      return res.status(400).json({ error: `Parâmetro não permitido: ${k}` });
    }
  }
  if (raw.scope !== undefined && raw.scope !== 'self' && raw.scope !== 'all') {
    return res.status(400).json({ error: 'Parâmetro scope inválido.' });
  }

  try {
    const targetUserId = raw.scope === 'all' ? undefined : req.user!.id;
    const result = await triggerManualPipelineEnhancement(targetUserId);
    res.status(202).json({
      ok: true,
      queued: true,
      message: 'Reclassificação semântica enfileirada no worker CPU.',
      result,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Falha ao enfileirar aprimoramento' });
  }
});

export default router;
