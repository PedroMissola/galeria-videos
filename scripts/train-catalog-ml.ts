import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../backend/config/paths.js';
import {
  CATALOG_JSON_PATH,
  ML_AUDIT_PATH,
  ML_DIR,
  ML_MODEL_PATH,
  type PersistedMlModel,
} from '../backend/ml/catalogStore.js';
import { fitHierarchicalFamilies } from '../backend/ml/layerA_clustering.js';
import {
  bootstrapFunctionalCategory,
  detectLanguage,
  extractColorsAndModifiers,
  OnlineSGDClassifier,
  trainLayerBClassifier,
} from '../backend/ml/layerB_classifier.js';
import { HybridSearchEngine, type CatalogVideoRecord } from '../backend/ml/layerC_search.js';
import { preprocessInventory, type RawInventoryVideo } from '../backend/ml/preprocess.js';

function main() {
  const t0 = performance.now();
  const inventoryPath = path.join(PROJECT_ROOT, 'videos_inventory.json');
  if (!fs.existsSync(inventoryPath)) {
    console.error(`Arquivo não encontrado: ${inventoryPath}`);
    process.exit(1);
  }

  const rawItems = JSON.parse(fs.readFileSync(inventoryPath, 'utf8')) as RawInventoryVideo[];

  // 1. Preprocessing & Technical Truth
  const preprocessed = preprocessInventory(rawItems);

  // 2. Layer A: TF-IDF (Word + Char N-grams) + Agglomerative Hierarchical Clustering
  const { assignments, assignmentsByIndex, model: layerAModel } = fitHierarchicalFamilies(preprocessed);

  // 3. Layer B: OnlineSGDClassifier + Fuzzy + Multi-dimensional labeling
  const sgdClassifier = trainLayerBClassifier(preprocessed);

  let sgdMatchesBootstrap = 0;
  const catalogVideos: CatalogVideoRecord[] = preprocessed.map((v, idx) => {
    const fam = assignmentsByIndex[idx] ??
      assignments.get(v.raw_name) ?? {
        family: 'Outros',
        subfamily: 'Principal',
        similarity: 0,
      };
    const ruleCat = bootstrapFunctionalCategory(v.raw_name, v.clean_name);
    const sgdPred = sgdClassifier.predict(`${v.clean_name} ${v.theme_stem}`);
    if (sgdPred.label === ruleCat) sgdMatchesBootstrap += 1;

    const { colors, modifiers } = extractColorsAndModifiers(v.clean_name);
    const language = detectLanguage(v.raw_name, v.clean_name);

    return {
      id: `vid_${idx + 1}`,
      raw_name: v.raw_name,
      clean_name: v.clean_name,
      theme_stem: v.theme_stem,
      status: v.status,
      resolution: v.resolution,
      width: v.width,
      height: v.height,
      aspect_ratio: v.aspect_ratio,
      format: v.format,
      quality: v.quality,
      family: fam.family,
      subfamily: fam.subfamily,
      functional_category: sgdPred.label as CatalogVideoRecord['functional_category'],
      category_confidence: sgdPred.confidence,
      colors,
      modifiers,
      language,
      name_format_mismatch: v.mismatch.diverged,
      mismatch_reason: v.mismatch.reason,
    };
  });

  // 4. Layer C: Hybrid Search Engine validation (bilingual + morphological queries)
  const searchEngine = new HybridSearchEngine(catalogVideos);
  const probeQueries = ['dourado', 'azul', 'contagem', 'santa ceia', 'pascoa'];
  const searchSmoke = probeQueries.map((q) => {
    const res = searchEngine.search(q, {}, 5);
    return {
      query: q,
      total: res.total,
      expanded_terms: res.expanded_terms,
      top_3: res.items.slice(0, 3).map((i) => `${i.clean_name} [${i.format} ${i.quality}]`),
    };
  });

  // Validate incremental partial_fit (human-in-the-loop) on a clone so production model stays clean
  const sgdClone = OnlineSGDClassifier.fromJSON(JSON.parse(JSON.stringify(sgdClassifier.toJSON())));
  const stepsBefore = sgdClone.stepCount;
  sgdClone.partialFit(
    [{ text: 'Christmas Metal Curtains Red', label: 'Backgrounds / Loops Visuais' }],
    1,
  );
  const stepsAfter = sgdClone.stepCount;

  // Build audit summary
  const familiesSet = new Set<string>();
  const subfamiliesSet = new Set<string>();
  const categoryCounts: Record<string, number> = {};
  const formatCounts: Record<string, number> = {};
  const languageCounts: Record<string, number> = {};
  const quarantined: Array<{ name: string; resolution: string }> = [];
  const divergences: Array<{
    raw_name: string;
    resolution: string;
    aspect_ratio: number | null;
    claimed_format: string | null;
    real_format: string;
    reason: string | null;
  }> = [];

  for (let i = 0; i < catalogVideos.length; i += 1) {
    const cv = catalogVideos[i];
    const pp = preprocessed[i];

    familiesSet.add(cv.family);
    subfamiliesSet.add(`${cv.family} -> ${cv.subfamily}`);
    categoryCounts[cv.functional_category] = (categoryCounts[cv.functional_category] || 0) + 1;
    formatCounts[cv.format] = (formatCounts[cv.format] || 0) + 1;
    languageCounts[cv.language] = (languageCounts[cv.language] || 0) + 1;

    if (cv.status === 'corrupted') {
      quarantined.push({ name: cv.raw_name, resolution: cv.resolution });
    }
    if (cv.name_format_mismatch) {
      divergences.push({
        raw_name: cv.raw_name,
        resolution: cv.resolution,
        aspect_ratio: cv.aspect_ratio,
        claimed_format: pp.mismatch.claimed_format,
        real_format: cv.format,
        reason: cv.mismatch_reason,
      });
    }
  }

  const topFamilies = layerAModel.familyCentroids
    .map((f) => ({
      family: f.family,
      subfamilies_count: f.subfamilies.length,
      subfamilies: f.subfamilies.map((s) => s.subfamily),
      videos_count: catalogVideos.filter((v) => v.family === f.family).length,
    }))
    .sort((a, b) => b.videos_count - a.videos_count);

  const durationMs = Math.round(performance.now() - t0);

  const auditReport = {
    generated_at: new Date().toISOString(),
    duration_ms: durationMs,
    total_videos: catalogVideos.length,
    valid_videos: catalogVideos.length - quarantined.length,
    corrupted_quarantined: quarantined,
    families_count: familiesSet.size,
    subfamilies_count: subfamiliesSet.size,
    sgd_bootstrap_agreement: `${((sgdMatchesBootstrap / catalogVideos.length) * 100).toFixed(2)}%`,
    sgd_partial_fit_verified: stepsAfter === stepsBefore + 1,
    category_counts: categoryCounts,
    format_counts: formatCounts,
    language_counts: languageCounts,
    divergences_count: divergences.length,
    divergences,
    top_20_families: topFamilies.slice(0, 20),
    search_validation: searchSmoke,
  };

  if (!fs.existsSync(ML_DIR)) fs.mkdirSync(ML_DIR, { recursive: true });

  const persistedModel: PersistedMlModel = {
    version: 1,
    trained_at: new Date().toISOString(),
    layerA: layerAModel,
    layerB_sgd: sgdClassifier.toJSON(),
  };

  fs.writeFileSync(ML_MODEL_PATH, JSON.stringify(persistedModel, null, 2), 'utf8');
  fs.writeFileSync(ML_AUDIT_PATH, JSON.stringify(auditReport, null, 2), 'utf8');
  fs.writeFileSync(
    CATALOG_JSON_PATH,
    JSON.stringify({ summary: auditReport, videos: catalogVideos }, null, 2),
    'utf8',
  );

  console.log(JSON.stringify(auditReport, null, 2));
}

main();
