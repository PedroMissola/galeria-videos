import { Router } from 'express';
import { authedMiddleware, requireAdmin, type AuthedRequest } from '../auth/auth.js';
import { mlCatalogStore } from '../ml/catalogStore.js';
import { FUNCTIONAL_CATEGORIES, type FunctionalCategory } from '../ml/layerB_classifier.js';

const router = Router();
router.use(...authedMiddleware);

// GET /api/ml-catalog/search?q=...&format=...&quality=...&category=...&family=...&subfamily=...&color=...&language=...
router.get('/search', (req: AuthedRequest, res) => {
  const engine = mlCatalogStore.getEngineForUser(req.user!.id);
  if (!engine) {
    return res.status(404).json({
      error: 'Catálogo ML não encontrado. Execute scripts/train-catalog-ml.ts primeiro.',
    });
  }

  const q = String(req.query.q || '');
  const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 60;
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : 60;

  const result = engine.search(
    q,
    {
      format: req.query.format ? String(req.query.format) : undefined,
      quality: req.query.quality ? String(req.query.quality) : undefined,
      functional_category: req.query.category ? String(req.query.category) : undefined,
      family: req.query.family ? String(req.query.family) : undefined,
      subfamily: req.query.subfamily ? String(req.query.subfamily) : undefined,
      color: req.query.color ? String(req.query.color) : undefined,
      language: req.query.language ? String(req.query.language) : undefined,
      status: (req.query.status ? String(req.query.status) : 'valid') as 'valid' | 'corrupted' | 'all',
    },
    limit,
  );

  res.json(result);
});

// POST /api/ml-catalog/feedback — Human-in-the-loop incremental partial_fit (admin only)
router.post('/feedback', requireAdmin, async (req: AuthedRequest, res) => {
  const { name, functional_category, colors, language } = req.body ?? {};
  if (!name || typeof name !== 'string' || !name.trim() || name.length > 500) {
    return res.status(400).json({ error: 'Campo "name" é obrigatório.' });
  }
  if (
    functional_category !== undefined &&
    (typeof functional_category !== 'string' ||
      !FUNCTIONAL_CATEGORIES.includes(functional_category as FunctionalCategory))
  ) {
    return res.status(400).json({ error: 'Categoria funcional inválida.' });
  }
  if (
    colors !== undefined &&
    (!Array.isArray(colors) ||
      colors.length > 32 ||
      !colors.every((c) => typeof c === 'string'))
  ) {
    return res.status(400).json({ error: 'Campo "colors" deve ser um array de strings.' });
  }
  if (language !== undefined && language !== 'PT-BR' && language !== 'EN / Universal') {
    return res.status(400).json({ error: 'Idioma inválido.' });
  }

  try {
    const out = await mlCatalogStore.applyFeedback({
      name,
      functional_category: functional_category as FunctionalCategory | undefined,
      colors,
      language,
    });
    res.json(out);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Falha ao aplicar feedback incremental.' });
  }
});

// GET /api/ml-catalog/audit — returns generated audit report (admin only)
router.get('/audit', requireAdmin, (_req: AuthedRequest, res) => {
  const report = mlCatalogStore.getAuditReport();
  if (!report) {
    return res.status(404).json({ error: 'Relatório de auditoria não encontrado.' });
  }
  res.json(report);
});

export default router;
