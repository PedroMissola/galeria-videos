import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';
import { classifyVideoSpecs } from './taxonomy.js';

export type TagCategory = 'projeto' | 'evento' | 'visual' | 'tecnico';

export interface VideoClassificationResult {
  nomeArquivo: string;
  nomePrincipal: string;
  tagsExtraidas: string[];
  tagsClassificadas: {
    projeto: string[];
    evento: string[];
    visual: string[];
    tecnico: string[];
  };
  categoriaAgrupamento: string;
  extensao: string;
  prefixo: string | null;
  sufixo: string | null;
  isRegexValid: boolean;
}

const KNOWN_EVENTS = new Set([
  'pascoa', 'easter', 'resurreicao', 'resurrection',
  'natal', 'christmas', 'advento', 'advent', 'natalina',
  'sexta-feira santa', 'good friday', 'crucificao', 'crucifixion',
  'santa ceia', 'ceia', 'communion', 'lords supper',
  'ano novo', 'new year', 'reveillon', 'pentecostes', 'pentecost',
  'quaresma', 'lent', 'dia dos pais', 'fathers day', 'dia das maes', 'mothers day',
  'bem-vindo', 'bem vindo', 'welcome', 'contador', 'countdown', 'coutdown',
]);

const KNOWN_COLORS = new Set([
  'blue', 'navy', 'azul', 'green', 'greenish', 'verde', 'esmeralda',
  'orange', 'laranja', 'purple', 'roxo', 'violeta', 'gray', 'grey', 'cinza',
  'black', 'preto', 'dark', 'escuro', 'white', 'branco', 'brown', 'marrom',
  'red', 'vermelho', 'yellow', 'amarelo', 'gold', 'dourado', 'golden',
  'sepia', 'cyan', 'ciano', 'teal', 'magenta', 'pink', 'rosa',
]);

const KNOWN_VISUALS = new Set([
  'vertical', 'horizontal', 'lines', 'segments', 'bars', 'arches', 'arc',
  'circle', 'circles', 'box', 'rotation', 'tunnel', 'oval', 'border',
  'filled', 'base', 'bottom', 'top', 'smoke', 'clouds', 'particles',
  'ribbons', 'gradient', 'blur', 'speed', 'neon', 'wave', 'waves',
  'texture', 'light', 'abstract', 'glow', 'mirror', 'cross', 'moss', 'glass',
]);

const TECHNICAL_TOKENS = new Set([
  '1080p', '4k', 'uhd', 'fhd', 'qhd', '1440p', '720p', 'hd',
  'ultrawide', 'ultra-wide', 'super_ultrawide', 'super-ultrawide',
  'triple_ultrawide', 'triple-ultrawide', 'superwide', 'wide',
  '9:16', '9-16', '9_16', '1:1', '1-1', '1_1', '4:3', '4-3', '4_3',
  '1920x1080', '3840x2160', '2560x1440', '1280x720', '3440x1440', '5120x1440',
  'worshipwide', 'mp4', 'mov', 'mkv', 'webm', 'avi',
]);

const STOPWORDS = new Set([
  'with', 'and', 'or', 'without', 'down', 'up', 'from', 'for', 'of', 'in',
  'to', 'by', 'on', 'at', 'the', 'a', 'an', 'de', 'da', 'do', 'com', 'sem',
  'para', 'em', 'video', 'videos', 'fundo', 'fundos', 'background', 'motion',
]);

function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function titleCase(str: string): string {
  return str
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length <= 2 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

/**
 * Classifies a video filename into clean semantic metadata without hardcoding
 * mandatory vendor suffixes like -WORSHIPWIDE.
 */
export function classifyVideoMetadata(fileName: string): VideoClassificationResult {
  const extMatch = fileName.match(/\.([a-zA-Z0-9]{2,5})$/);
  const extensao = extMatch ? extMatch[1].toLowerCase() : 'mp4';
  const baseName = fileName.replace(/\.[a-zA-Z0-9]{2,5}$/, '');

  // Strip optional trailing watermark/counter like -WORSHIPWIDE or -WORSHIPWIDE_1
  const cleanedBase = baseName.replace(/[-_](?:WORSHIPWIDE)(?:[_-]\d+)?$/i, '');
  const isRegexValid = cleanedBase !== baseName;

  const multiWordEvents = Array.from(KNOWN_EVENTS).filter((ev) => ev.includes(' ') || ev.includes('-'));
  const normalizedJoined = normalizeText(cleanedBase).replace(/[-_\s]+/g, ' ');

  const rawTokens = cleanedBase
    .split(/[-_\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const projeto: string[] = [];
  const evento: string[] = [];
  const visual: string[] = [];
  const tecnico: string[] = [];
  const tagsExtraidas: string[] = [];
  const seenTag = new Set<string>();

  for (const ev of multiWordEvents) {
    const evNorm = ev.replace(/-/g, ' ');
    const escapedEv = evNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\s)${escapedEv}(?:\\s|$)`).test(normalizedJoined)) {
      const label = titleCase(evNorm);
      evento.push(label);
      if (!seenTag.has(evNorm)) {
        seenTag.add(evNorm);
        tagsExtraidas.push(label);
      }
    }
  }

  for (const token of rawTokens) {
    const norm = normalizeText(token);
    if (!norm || norm.length <= 1) continue;

    if (TECHNICAL_TOKENS.has(norm) || /^\d{3,4}x\d{3,4}$/.test(norm)) {
      tecnico.push(token.toUpperCase());
      continue;
    }

    if (STOPWORDS.has(norm) || /^\d+$/.test(norm)) {
      continue;
    }

    if (!seenTag.has(norm)) {
      seenTag.add(norm);
      tagsExtraidas.push(token);
    }

    if (KNOWN_EVENTS.has(norm)) {
      evento.push(token);
    } else if (KNOWN_COLORS.has(norm) || KNOWN_VISUALS.has(norm)) {
      visual.push(token);
    } else {
      projeto.push(token);
    }
  }

  let nomePrincipal = 'Video';
  if (projeto.length > 0) {
    nomePrincipal = titleCase(projeto.slice(0, 2).join(' '));
  } else if (evento.length > 0) {
    nomePrincipal = titleCase(evento[0]);
  } else if (visual.length > 0) {
    nomePrincipal = titleCase(visual.slice(0, 2).join(' '));
  } else if (tagsExtraidas.length > 0) {
    nomePrincipal = titleCase(tagsExtraidas[0]);
  }

  let categoriaAgrupamento = nomePrincipal;
  if (evento.length > 0) {
    categoriaAgrupamento = `${titleCase(evento[0])}${projeto.length > 0 ? ` — ${titleCase(projeto[0])}` : ''}`;
  } else if (projeto.length > 0 && visual.length > 0) {
    const keyVis = visual.find((v) => !KNOWN_COLORS.has(normalizeText(v)));
    if (keyVis) {
      categoriaAgrupamento = `${titleCase(projeto[0])} — ${titleCase(keyVis)}`;
    }
  }

  return {
    nomeArquivo: fileName,
    nomePrincipal,
    tagsExtraidas,
    tagsClassificadas: {
      projeto,
      evento,
      visual,
      tecnico,
    },
    categoriaAgrupamento,
    extensao,
    prefixo: projeto[0] ?? null,
    sufixo: visual.length > 0 ? visual.join('-') : null,
    isRegexValid,
  };
}

export interface CorpusEnhancementResult {
  videosProcessed: number;
  clustersCount: number;
  topNamesCount: number;
  durationMs: number;
}

export function runClassificationForUser(userId: string): { processed: number } {
  const rows = db
    .prepare('SELECT id, name, width, height FROM videos WHERE user_id = ?')
    .all(userId) as Array<{ id: string; name: string; width: number; height: number }>;

  if (rows.length === 0) return { processed: 0 };

  const updVideo = db.prepare(
    `UPDATE videos SET
       format_key = ?, formato_resolucao = ?, aspect_ratio_key = ?, resolution_key = ?,
       nome_principal = ?, tags_extraidas = ?, categoria_agrupamento = ?, extensao = ?
     WHERE user_id = ? AND id = ?`,
  );

  const updMeta = db.prepare(
    `INSERT INTO video_pipeline_metadata (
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
       processed_at          = unixepoch()`,
  );

  db.transaction(() => {
    for (const r of rows) {
      const specs = classifyVideoSpecs(r.name, r.width, r.height);
      const cls = classifyVideoMetadata(r.name);
      const tagsJson = JSON.stringify(cls.tagsExtraidas);

      updVideo.run(
        specs.formatKey,
        specs.formatKey,
        specs.aspectRatioKey,
        specs.resolutionKey,
        cls.nomePrincipal,
        tagsJson,
        cls.categoriaAgrupamento,
        cls.extensao,
        userId,
        r.id,
      );

      updMeta.run(
        userId,
        r.id,
        r.name,
        cls.nomePrincipal,
        specs.formatKey,
        tagsJson,
        JSON.stringify(cls.tagsClassificadas),
        cls.categoriaAgrupamento,
        cls.extensao,
        cls.prefixo,
        cls.sufixo,
        cls.isRegexValid ? 1 : 0,
      );
    }
  })();

  return { processed: rows.length };
}

export function runCorpusEnhancement(_triggerType?: string): CorpusEnhancementResult {
  const start = Date.now();
  const users = db.prepare('SELECT DISTINCT user_id FROM videos').all() as Array<{ user_id: string }>;
  let videosProcessed = 0;

  for (const u of users) {
    const res = runClassificationForUser(u.user_id);
    videosProcessed += res.processed;
  }

  const clustersCount = (
    db.prepare('SELECT COUNT(DISTINCT categoria_agrupamento) AS c FROM videos').get() as { c: number }
  ).c;
  const topNamesCount = (
    db.prepare('SELECT COUNT(DISTINCT nome_principal) AS c FROM videos').get() as { c: number }
  ).c;

  const durationMs = Date.now() - start;
  logger.info('Corpus enhancement completed', {
    videosProcessed,
    clustersCount,
    topNamesCount,
    durationMs,
  });

  return { videosProcessed, clustersCount, topNamesCount, durationMs };
}

