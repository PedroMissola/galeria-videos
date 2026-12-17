import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT, THUMB_CACHE_DIR } from '../backend/config/paths.js';
import { bumpCatalogVersion, closeDatabases, db, migrate } from '../backend/database/db.js';
import {
  computeDupSignatureJs,
  reconcileCatalogCounters,
  runIntegrityAudit,
} from '../backend/database/enterpriseSchema.js';
import { ioCoordinator } from '../backend/database/ioCoordinator.js';
import {
  CATALOG_JSON_PATH,
  ML_AUDIT_PATH,
  ML_DIR,
  ML_MODEL_PATH,
  type PersistedMlModel,
} from '../backend/ml/catalogStore.js';
import { fitHierarchicalFamilies } from '../backend/ml/layerA_clustering.js';
import {
  detectLanguage,
  extractColorsAndModifiers,
  trainLayerBClassifier,
} from '../backend/ml/layerB_classifier.js';
import { type CatalogVideoRecord } from '../backend/ml/layerC_search.js';
import { preprocessInventory, type RawInventoryVideo } from '../backend/ml/preprocess.js';
import { CURRENT_CLASSIFIER_VERSION } from '../backend/runtime/jobOrchestrator.js';
import { queryCatalog } from '../backend/services/catalogService.js';
import { classifyVideoSpecs } from '../backend/services/taxonomy.js';
import { classifyVideoMetadata } from '../backend/services/videoClassifier.js';

interface DbVideoRow {
  user_id: string;
  id: string;
  name: string;
  width: number;
  height: number;
  duration_seconds: number;
  md5_checksum: string | null;
}

function clearThumbnailCacheDir(): number {
  if (!fs.existsSync(THUMB_CACHE_DIR)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(THUMB_CACHE_DIR)) {
    const full = path.join(THUMB_CACHE_DIR, entry);
    try {
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        fs.rmSync(full, { recursive: true, force: true });
      } else {
        fs.unlinkSync(full);
      }
      removed += 1;
    } catch {}
  }
  return removed;
}

async function main() {
  const t0 = performance.now();

  // 1. Apply schema migrations (adds ML columns, indexes, views, triggers)
  migrate();

  // 2. Clear thumbnail disk cache (metadata is refreshed after ML pipeline completes)
  const clearedThumbEntries = clearThumbnailCacheDir();

  // 3. Load all videos from SQLite
  const dbRows = db
    .prepare(
      `SELECT user_id, id, name, width, height, duration_seconds, md5_checksum
       FROM videos
       ORDER BY rowid ASC`,
    )
    .all() as DbVideoRow[];

  if (dbRows.length === 0) {
    console.log(JSON.stringify({ ok: false, reason: 'Nenhum vídeo encontrado na tabela videos.' }));
    closeDatabases();
    return;
  }

  // 4. Run 3-Layer ML pipeline over all DB records
  const rawInputs: RawInventoryVideo[] = dbRows.map((r) => {
    const w = Number(r.width || 0);
    const h = Number(r.height || 0);
    const ar = w > 0 && h > 0 ? Number((w / h).toFixed(2)) : null;
    return {
      name: r.name,
      resolution: `${w}x${h}`,
      aspect_ratio: ar,
      type: 'auto',
    };
  });

  const preprocessed = preprocessInventory(rawInputs);
  const { assignments, model: layerAModel } = fitHierarchicalFamilies(preprocessed);
  const sgdClassifier = trainLayerBClassifier(preprocessed);

  const enrichedItems = dbRows.map((row, idx) => {
    const pp = preprocessed[idx];
    const fam = assignments.get(pp.raw_name) ?? {
      family: 'Outros',
      subfamily: 'Principal',
      similarity: 0,
    };
    const sgdPred = sgdClassifier.predict(`${pp.clean_name} ${pp.theme_stem}`);
    const { colors, modifiers } = extractColorsAndModifiers(pp.clean_name);
    const language = detectLanguage(pp.raw_name, pp.clean_name);
    const specs = classifyVideoSpecs(row.name, row.width, row.height);
    const baseMeta = classifyVideoMetadata(row.name);
    const dupSig = computeDupSignatureJs(row.name, row.duration_seconds, row.md5_checksum);

    const enrichedTags = Array.from(
      new Set([
        ...baseMeta.tagsExtraidas,
        ...colors,
        ...modifiers,
        fam.family,
        ...(fam.subfamily !== 'Principal' ? [fam.subfamily] : []),
      ]),
    );

    const catalogRecord: CatalogVideoRecord = {
      id: row.id,
      raw_name: pp.raw_name,
      clean_name: pp.clean_name,
      theme_stem: pp.theme_stem,
      status: pp.status,
      resolution: pp.resolution,
      width: pp.width,
      height: pp.height,
      aspect_ratio: pp.aspect_ratio,
      format: pp.format,
      quality: pp.quality,
      family: fam.family,
      subfamily: fam.subfamily,
      functional_category: sgdPred.label as CatalogVideoRecord['functional_category'],
      category_confidence: sgdPred.confidence,
      colors,
      modifiers,
      language,
      name_format_mismatch: pp.mismatch.diverged,
      mismatch_reason: pp.mismatch.reason,
    };

    return {
      row,
      pp,
      fam,
      sgdPred,
      colors,
      modifiers,
      language,
      specs,
      baseMeta,
      dupSig,
      enrichedTags,
      catalogRecord,
    };
  });

  // 5. Persist ML artifacts
  if (!fs.existsSync(ML_DIR)) fs.mkdirSync(ML_DIR, { recursive: true });
  const clearedMetaRows = db.prepare('DELETE FROM video_pipeline_metadata').run().changes;
  const persistedModel: PersistedMlModel = {
    version: 1,
    trained_at: new Date().toISOString(),
    layerA: layerAModel,
    layerB_sgd: sgdClassifier.toJSON(),
  };
  fs.writeFileSync(ML_MODEL_PATH, JSON.stringify(persistedModel, null, 2), 'utf8');
  fs.writeFileSync(
    CATALOG_JSON_PATH,
    JSON.stringify(
      {
        summary: {
          generated_at: new Date().toISOString(),
          total_videos: enrichedItems.length,
          families_count: layerAModel.familyCentroids.length,
        },
        videos: enrichedItems.map((e) => e.catalogRecord),
      },
      null,
      2,
    ),
    'utf8',
  );

  // 6. Rewrite ALL records in videos & video_pipeline_metadata via ioCoordinator
  const SQL_UPD_VIDEO = `UPDATE videos SET
       width = ?, height = ?,
       aspect_ratio_key = ?, aspect_ratio_label = ?,
       resolution_key = ?, format_key = ?, resolution_label = ?,
       is_ultrawide = ?, is_4k = ?, is_1440p = ?, is_1080p = ?, is_720p = ?,
       is_vertical = ?, is_square = ?, is_4_3 = ?,
       nome_principal = ?, formato_resolucao = ?,
       tags_extraidas = ?, categoria_agrupamento = ?, extensao = ?,
       dup_signature = ?,
       clean_name = ?, theme_stem = ?, ml_family = ?, ml_subfamily = ?,
       functional_category = ?, colors_json = ?, modifiers_json = ?, language = ?,
       media_status = ?, name_format_mismatch = ?,
       cached_at = unixepoch()
     WHERE user_id = ? AND id = ?`;

  const SQL_INS_META = `INSERT INTO video_pipeline_metadata (
       user_id, video_id, nome_arquivo, nome_principal, formato_resolucao,
       tags_extraidas, tags_classificadas, categoria_agrupamento, extensao,
       prefixo, sufixo, is_regex_valid, processed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
     ON CONFLICT(user_id, video_id) DO UPDATE SET
       nome_arquivo          = excluded.nome_arquivo,
       nome_principal        = excluded.nome_principal,
       formato_resolucao     = excluded.formato_resolucao,
       tags_extraidas        = excluded.tags_extraidas,
       tags_classificadas    = excluded.tags_classificadas,
       categoria_agrupamento = excluded.categoria_agrupamento,
       extensao              = excluded.extensao,
       prefixo               = excluded.prefixo,
       sufixo                = excluded.sufixo,
       is_regex_valid        = excluded.is_regex_valid,
       processed_at          = unixepoch()`;

  const rewrittenCount = await ioCoordinator.writeInChunks(
    'apply-ml-to-db',
    enrichedItems,
    120,
    (slice, _writer, stmt) => {
      const updVideo = stmt(SQL_UPD_VIDEO);
      const insMeta = stmt(SQL_INS_META);

      for (const item of slice) {
        const tagsJson = JSON.stringify(item.enrichedTags);
        updVideo.run(
          item.specs.width,
          item.specs.height,
          item.specs.aspectRatioKey,
          item.specs.aspectRatioLabel,
          item.specs.resolutionKey,
          item.specs.formatKey,
          item.specs.resolutionLabel,
          item.specs.isUltrawide ? 1 : 0,
          item.specs.is4K ? 1 : 0,
          item.specs.is1440p ? 1 : 0,
          item.specs.is1080p ? 1 : 0,
          item.specs.is720p ? 1 : 0,
          item.specs.isVertical ? 1 : 0,
          item.specs.isSquare ? 1 : 0,
          item.specs.is4_3 ? 1 : 0,
          item.fam.family || item.baseMeta.nomePrincipal,
          item.specs.formatKey,
          tagsJson,
          item.sgdPred.label,
          item.baseMeta.extensao,
          item.dupSig,
          item.pp.clean_name,
          item.pp.theme_stem,
          item.fam.family,
          item.fam.subfamily,
          item.sgdPred.label,
          JSON.stringify(item.colors),
          JSON.stringify(item.modifiers),
          item.language,
          item.pp.status,
          item.pp.mismatch.diverged ? 1 : 0,
          item.row.user_id,
          item.row.id,
        );

        insMeta.run(
          item.row.user_id,
          item.row.id,
          item.row.name,
          item.fam.family || item.baseMeta.nomePrincipal,
          item.specs.formatKey,
          tagsJson,
          JSON.stringify(item.baseMeta.tagsClassificadas),
          item.sgdPred.label,
          item.baseMeta.extensao,
          item.baseMeta.prefixo,
          item.baseMeta.sufixo,
          item.baseMeta.isRegexValid ? 1 : 0,
        );
      }
    },
    { priority: 'urgent' },
  );

  // 7. Rebuild FTS5, reconcile counters, bump catalog_version, then checkpoint/vacuum outside tx
  const userIds = Array.from(new Set(dbRows.map((r) => r.user_id)));
  await ioCoordinator.enqueueWrite(
    'apply-ml-to-db:finalize',
    (writer) => {
      writer.exec("INSERT INTO videos_fts(videos_fts) VALUES('rebuild');");
      reconcileCatalogCounters(writer);
      for (const uid of userIds) {
        bumpCatalogVersion(uid, {
          resetDirty: true,
          classifierVersion: CURRENT_CLASSIFIER_VERSION,
        });
      }
      writer.exec('ANALYZE;');
    },
    { priority: 'urgent' },
  );

  db.pragma('wal_checkpoint(TRUNCATE)');
  db.pragma('incremental_vacuum(256)');
  db.pragma('optimize');

  const audit = runIntegrityAudit(db);

  // 8. Live SQLite catalog query verification
  const firstUserId = userIds[0];
  const sampleDourado = queryCatalog(firstUserId, { q: 'dourado', limit: 4 });
  const sampleAzul = queryCatalog(firstUserId, { q: 'azul', limit: 4 });
  const sampleGrid = queryCatalog(firstUserId, { limit: 4 });

  // Update audit_report.json with fresh DB run
  fs.writeFileSync(
    ML_AUDIT_PATH,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        source: 'sqlite:videos',
        total_videos: enrichedItems.length,
        rewritten_count: rewrittenCount,
        families_count: layerAModel.familyCentroids.length,
        integrity: audit,
      },
      null,
      2,
    ),
    'utf8',
  );

  console.log(
    JSON.stringify(
      {
        ok: true,
        durationMs: Math.round(performance.now() - t0),
        clearedThumbEntries,
        clearedMetaRows,
        rewrittenCount,
        familiesCount: layerAModel.familyCentroids.length,
        integrity: audit,
        liveSearchCheck: {
          catalogTotalValid: sampleGrid.summary.totalCatalogVideos,
          corruptedQuarantined: sampleGrid.summary.corruptedCount,
          categoriesFacet: sampleGrid.facets.categories,
          languagesFacet: sampleGrid.facets.languages,
          top5Colors: sampleGrid.facets.colors?.slice(0, 5),
          queryDouradoTotal: sampleDourado.summary.filteredCount,
          queryAzulTotal: sampleAzul.summary.filteredCount,
        },
      },
      null,
      2,
    ),
  );

  closeDatabases();
}

main().catch((err) => {
  console.error('Erro fatal ao aplicar ML no banco:', err);
  closeDatabases();
  process.exit(1);
});
