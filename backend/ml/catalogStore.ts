import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, PROJECT_ROOT } from '../config/paths.js';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { predictFamilyFromModel, type FamilyClusterModel } from './layerA_clustering.js';
import {
  bootstrapFunctionalCategory,
  detectLanguage,
  extractColorsAndModifiers,
  FUNCTIONAL_CATEGORIES,
  OnlineSGDClassifier,
  type FunctionalCategory,
  type SgdModelState,
  type VideoLanguage,
} from './layerB_classifier.js';
import { HybridSearchEngine, type CatalogVideoRecord } from './layerC_search.js';
import { classifyTechnicalTruth, normalizeVideoName } from './preprocess.js';

export const CATALOG_JSON_PATH = path.join(PROJECT_ROOT, 'videos_catalog.json');
export const ML_DIR = path.join(DATA_DIR, 'ml');
export const ML_MODEL_PATH = path.join(ML_DIR, 'catalog_model.json');
export const ML_AUDIT_PATH = path.join(ML_DIR, 'audit_report.json');

const MAX_CACHED_USER_ENGINES = 16;

export interface PersistedMlModel {
  version: number;
  trained_at: string;
  layerA: FamilyClusterModel;
  layerB_sgd: SgdModelState;
}

interface DbVideoMlRow {
  id: string;
  name: string;
  width: number;
  height: number;
  clean_name: string | null;
  theme_stem: string | null;
  ml_family: string | null;
  ml_subfamily: string | null;
  functional_category: string | null;
  colors_json: string | null;
  modifiers_json: string | null;
  language: string | null;
  media_status: string | null;
  name_format_mismatch: number | null;
}

function parseStringArray(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return null;
  }
}

class MlCatalogStore {
  private model: PersistedMlModel | null = null;
  private sgd: OnlineSGDClassifier | null = null;
  private readonly userEngines = new Map<
    string,
    { cacheKey: string; engine: HybridSearchEngine }
  >();
  private feedbackEpoch = 0;
  private writeLock: Promise<void> = Promise.resolve();

  private withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeLock.then(fn, fn);
    this.writeLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private ensureModelLoaded(): boolean {
    if (this.model && this.sgd) return true;
    if (!fs.existsSync(ML_MODEL_PATH)) {
      return false;
    }

    this.model = JSON.parse(fs.readFileSync(ML_MODEL_PATH, 'utf8')) as PersistedMlModel;
    this.sgd = OnlineSGDClassifier.fromJSON(this.model.layerB_sgd);
    return true;
  }

  getEngineForUser(userId: string): HybridSearchEngine | null {
    if (!userId || !this.ensureModelLoaded()) return null;

    return ioCoordinator.dbRead('mlCatalog:loadUserEngine', (readConn, stmt) => {
      const countRow = stmt(
        'SELECT COUNT(*) AS c, COALESCE(MAX(cached_at), 0) AS maxCached FROM videos WHERE user_id = ?',
      ).get(userId) as { c: number; maxCached: number };
      const versionRow = stmt(
        'SELECT catalog_version FROM catalog_meta WHERE user_id = ? LIMIT 1',
      ).get(userId) as { catalog_version: number } | undefined;

      const cacheKey = `${versionRow?.catalog_version ?? 1}:${countRow.c}:${countRow.maxCached}:${this.feedbackEpoch}`;
      const cached = this.userEngines.get(userId);
      if (cached && cached.cacheKey === cacheKey) {
        return cached.engine;
      }

      const rows = stmt(
        `SELECT id, name, width, height, clean_name, theme_stem, ml_family, ml_subfamily,
                functional_category, colors_json, modifiers_json, language, media_status,
                name_format_mismatch
         FROM videos
         WHERE user_id = ?`,
      ).all(userId) as DbVideoMlRow[];

      const records: CatalogVideoRecord[] = rows.map((row) => {
        const width = Number(row.width || 0);
        const height = Number(row.height || 0);
        const ar = width > 0 && height > 0 ? +(width / height).toFixed(2) : null;
        const tech = classifyTechnicalTruth(row.name, width, height, ar);
        const norm =
          row.clean_name && row.theme_stem
            ? { clean_name: row.clean_name, theme_stem: row.theme_stem }
            : normalizeVideoName(row.name);

        const parsedColors = parseStringArray(row.colors_json);
        const parsedModifiers = parseStringArray(row.modifiers_json);
        const extracted =
          parsedColors === null || parsedModifiers === null
            ? extractColorsAndModifiers(norm.clean_name)
            : null;

        const colors = parsedColors ?? extracted!.colors;
        const modifiers = parsedModifiers ?? extracted!.modifiers;

        const fam = row.ml_family
          ? { family: row.ml_family, subfamily: row.ml_subfamily || 'Principal' }
          : this.model
            ? predictFamilyFromModel(norm.theme_stem, this.model.layerA)
            : { family: 'Outros', subfamily: 'Principal' };

        const functional_category: FunctionalCategory =
          row.functional_category &&
          FUNCTIONAL_CATEGORIES.includes(row.functional_category as FunctionalCategory)
            ? (row.functional_category as FunctionalCategory)
            : this.sgd
              ? (this.sgd.predict(`${norm.clean_name} ${norm.theme_stem}`).label as FunctionalCategory)
              : (bootstrapFunctionalCategory(row.name, norm.clean_name) as FunctionalCategory);

        const language: VideoLanguage =
          row.language === 'PT-BR' || row.language === 'EN / Universal'
            ? row.language
            : detectLanguage(row.name, norm.clean_name);

        const status: 'valid' | 'corrupted' =
          row.media_status === 'corrupted' || tech.status === 'corrupted' ? 'corrupted' : 'valid';

        return {
          id: row.id,
          raw_name: row.name,
          clean_name: norm.clean_name,
          theme_stem: norm.theme_stem,
          status,
          resolution: width > 0 && height > 0 ? `${width}x${height}` : '0x0',
          width,
          height,
          aspect_ratio: ar,
          format: tech.format,
          quality: tech.quality,
          family: fam.family,
          subfamily: fam.subfamily,
          functional_category,
          category_confidence: 1,
          colors,
          modifiers,
          language,
          name_format_mismatch: Boolean(row.name_format_mismatch) || tech.mismatch.diverged,
          mismatch_reason: tech.mismatch.reason,
        };
      });

      const engine = new HybridSearchEngine(records);
      if (this.userEngines.size >= MAX_CACHED_USER_ENGINES) {
        const oldestKey = this.userEngines.keys().next().value;
        if (oldestKey !== undefined) {
          this.userEngines.delete(oldestKey);
        }
      }
      this.userEngines.set(userId, { cacheKey, engine });
      return engine;
    });
  }

  getAuditReport(): Record<string, any> | null {
    if (!fs.existsSync(ML_AUDIT_PATH)) return null;
    return JSON.parse(fs.readFileSync(ML_AUDIT_PATH, 'utf8'));
  }

  async applyFeedback(input: {
    name: string;
    functional_category?: FunctionalCategory;
    colors?: string[];
    language?: 'PT-BR' | 'EN / Universal';
    userId?: string;
  }): Promise<{ updated: boolean; stepCount: number; predicted?: { label: string; confidence: number } }> {
    if (typeof input.name !== 'string' || input.name.trim().length === 0) {
      throw new Error('Campo "name" é obrigatório.');
    }
    if (
      input.functional_category !== undefined &&
      !FUNCTIONAL_CATEGORIES.includes(input.functional_category)
    ) {
      throw new Error('Categoria funcional inválida.');
    }
    if (
      input.colors !== undefined &&
      (!Array.isArray(input.colors) ||
        input.colors.length > 32 ||
        !input.colors.every((c) => typeof c === 'string'))
    ) {
      throw new Error('Campo "colors" deve ser um array de strings (máx. 32).');
    }
    if (
      input.language !== undefined &&
      input.language !== 'PT-BR' &&
      input.language !== 'EN / Universal'
    ) {
      throw new Error('Idioma inválido.');
    }

    return await this.withWriteLock(async () => {
      this.ensureModelLoaded();
      if (!this.sgd || !this.model) {
        throw new Error('Modelo ML ainda não treinado. Execute train-catalog-ml.ts primeiro.');
      }

      const text = input.name.trim();
      if (input.functional_category) {
        this.sgd.partialFit([{ text, label: input.functional_category }], 3);
      }

      this.model.layerB_sgd = this.sgd.toJSON();
      this.model.trained_at = new Date().toISOString();

      await fsp.mkdir(ML_DIR, { recursive: true });
      const tmpPath = `${ML_MODEL_PATH}.${process.pid}.${Date.now()}-${crypto.randomBytes(4).toString('hex')}.tmp`;
      try {
        await fsp.writeFile(tmpPath, JSON.stringify(this.model, null, 2), 'utf8');
        await fsp.rename(tmpPath, ML_MODEL_PATH);
      } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
      }

      if (input.functional_category || input.colors !== undefined || input.language !== undefined) {
        await ioCoordinator.enqueueWrite(
          'mlCatalog:applyFeedback',
          (writer) => {
            const setClauses: string[] = [];
            const params: unknown[] = [];

            if (input.functional_category) {
              setClauses.push('functional_category = ?');
              params.push(input.functional_category);
            }
            if (input.colors !== undefined) {
              setClauses.push('colors_json = ?');
              params.push(JSON.stringify(input.colors));
            }
            if (input.language !== undefined) {
              setClauses.push('language = ?');
              params.push(input.language);
            }

            if (setClauses.length === 0) return;

            if (input.userId) {
              writer
                .prepare(
                  `UPDATE videos SET ${setClauses.join(', ')}
                   WHERE user_id = ? AND (LOWER(name) = LOWER(?) OR LOWER(clean_name) = LOWER(?))`,
                )
                .run(...params, input.userId, text, text);
            } else {
              writer
                .prepare(
                  `UPDATE videos SET ${setClauses.join(', ')}
                   WHERE LOWER(name) = LOWER(?) OR LOWER(clean_name) = LOWER(?)`,
                )
                .run(...params, text, text);
            }
          },
          { priority: 'normal' },
        );
      }

      this.feedbackEpoch += 1;
      this.userEngines.clear();

      return {
        updated: true,
        stepCount: this.sgd.stepCount,
        predicted: this.sgd.predict(text),
      };
    });
  }
}

export const mlCatalogStore = new MlCatalogStore();
