import { db } from '../db.js';
import { logger } from '../logger.js';

/* =========================================================================
   TIPOS & INTERFACES DO PIPELINE
   ========================================================================= */

export type TagCategory = 'projeto' | 'evento' | 'visual' | 'tecnico';

export interface ClassifiedTag {
  tag: string;
  categoria: TagCategory;
  confianca: number;
}

export interface SplitResult {
  /** Lista bruta gerada diretamente pelo split('-') */
  rawTokens: string[];
  /** Lista de tokens limpos (sem extensões de arquivo residuais) */
  cleanTokens: string[];
}

export interface RegexParseResult {
  /** Se o arquivo correspondeu estritamente à fórmula da Regex canônica */
  isRegexValid: boolean;
  /** Bloco de termos que antecedem a resolução (opcional) */
  prefixo: string | null;
  /** Tag de formato / resolução isolada */
  resolucao: string | null;
  /** Bloco residual de termos após a resolução (opcional) */
  sufixo: string | null;
  /** Extensão de arquivo isolada (ex: mp4) */
  extensao: string;
  /** Nome base original */
  baseName: string;
}

export interface VideoMetadataEntity {
  id?: string;
  userId?: string;
  nomeArquivo: string;
  /** Entidade 1: Nome Principal identificado pelo NLP/Regex */
  nomePrincipal: string;
  /** Entidade 2: Formato / Resolução isolado */
  formatoResolucao: string;
  /** Entidade 3: Lista de tags extraídas e limpas */
  tagsExtraidas: string[];
  /** Detalhamento das tags classificadas pelo NLP */
  tagsClassificadas: {
    projeto: string[];
    evento: string[];
    visual: string[];
    tecnico: string[];
  };
  /** Entidade 4: Categoria de agrupamento inteligente gerada por clustering */
  categoriaAgrupamento: string;
  /** Entidade 5: Extensão do arquivo */
  extensao: string;
  /** Metadados contextuais adicionais */
  prefixo: string | null;
  sufixo: string | null;
  isRegexValid: boolean;
  tokensBrutos: string[];
}

/* =========================================================================
   CONSTANTES & REGEX OFICIAIS
   ========================================================================= */

/**
 * Fórmula Regex Canônica conforme especificação do usuário:
 * ^(?:(?P<prefixo>.+?)-)?(?P<resolucao>1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)(?:-(?P<sufixo>.+?))?-WORSHIPWIDE(?:\.\w+)?$
 * Em JS/TS os grupos de captura nomeados utilizam a sintaxe (?<nome>...)
 */
export const CANONICAL_REGEX =
  /^(?:(?<prefixo>.+?)-)?(?<resolucao>1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)(?:-(?<sufixo>.+?))?-WORSHIPWIDE(?:\.(?<extensao>\w+))?$/i;

/**
 * Regex de fallback tolerante para capturar arquivos com ligeiras variações
 * (ex: sufixo numérico pós-WORSHIPWIDE como WORSHIPWIDE_1 ou contadores)
 */
export const FALLBACK_REGEX =
  /^(?:(?<prefixo>.+?)-)?(?<resolucao>1080P\d*|4K\d*|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE|SUPERWIDE\d*|WIDE\d*)(?:-(?<sufixo>.+?))?-(?:WORSHIPWIDE|Worshipwide)(?:[_-]\d+)?(?:\.(?<extensao>\w+))?$/i;

/* =========================================================================
   DICIONÁRIOS E MODELO DE CONHECIMENTO SEMÂNTICO (NLP)
   ========================================================================= */

/**
 * Dicionário multilíngue de Eventos e Celebrações Litúrgicas / Calendário
 */
const KNOWN_EVENTS = new Set([
  'pascoa', 'páscoa', 'easter', 'resurreicao', 'resurreição', 'resurrection',
  'natal', 'christmas', 'advento', 'advent', 'natalina',
  'sexta-feira santa', 'good friday', 'crucificao', 'crucificação',
  'santa ceia', 'ceia', 'communion', 'lords supper',
  'ano novo', 'new year', 'reveillon', 'réveillon',
  'pentecostes', 'pentecost',
  'quaresma', 'lent',
  'dia dos pais', 'fathers day', 'dia das maes', 'mothers day',
  'bem-vindo', 'bem vindo', 'welcome', 'contador', 'countdown', 'coutdown'
]);

/**
 * Dicionário de Cores (Descritivos Visuais)
 */
const KNOWN_COLORS = new Set([
  'blue', 'navy-blue', 'navy blue', 'azul',
  'green', 'greenish', 'verde', 'esmeralda',
  'orange', 'laranja',
  'purple', 'roxo', 'violeta',
  'gray', 'grey', 'slate-gray', 'slate gray', 'cinza',
  'black', 'preto', 'dark', 'escuro',
  'white', 'branco', 'black-and-white', 'black and white',
  'brown', 'marrom',
  'red', 'red-hot', 'red hot', 'vermelho',
  'yellow', 'amarelo',
  'gold', 'dourado', 'golden',
  'sepia', 'sépia',
  'cyan', 'ciano', 'teal', 'magenta', 'pink', 'rosa'
]);

/**
 * Dicionário de Padrões Visuais, Formas e Movimento (Descritivos Visuais)
 */
const KNOWN_VISUAL_SHAPES_AND_MOTIONS = new Set([
  'vertical-lines', 'vertical lines', 'vertical', 'horizontal', 'lines',
  'horizontal-segments', 'horizontal segments', 'segments',
  'bars', 'arches', 'arc', 'arches-down', 'arches down', 'arches-up', 'arches up',
  'circle', 'circles', 'box', 'rotation', 'tunnel', 'oval',
  'border', 'without-border', 'without border', 'filled', 'base', 'bottom', 'top',
  'smoke', 'clouds', 'particles',
  'ribbons', 'gradient', 'blur', 'speed', 'neon', 'wave', 'waves',
  'texture', 'light', 'dark', 'abstract', 'glow', 'mirror', 'cross-lines'
]);

/**
 * Conectivos, preposições e stopwords que não devem ser classificados como projetos principais
 */
const STOPWORDS_CONNECTORS = new Set([
  'with', 'and', 'or', 'without', 'down', 'up', 'from', 'for', 'of', 'in', 'to', 'by', 'on', 'at'
]);

/**
 * Dicionário de Projetos e Temas Recorrentes (identificados no corpus)
 * Inclui os padrões chave requeridos: JESUS, Glass, Moss, Sand, etc.
 */
const KNOWN_PROJECTS = new Set([
  'jesus', 'ele-vive', 'ele vive', 'glass', 'moss', 'sand', 'brushstrokes',
  'boreal', 'chrome', 'cross', 'silhouettes', 'lines', 'box', 'bars', 'clouds',
  'garden', 'colorful-smoke', 'colorful smoke', 'old-colors', 'old colors',
  'gradient', 'ribbons', 'contador', 'countdown', 'abstract-chrome', 'coutdown',
  'aurora', 'chess', 'direction', 'floral', 'flowers', 'prt'
]);

/* =========================================================================
   FASE 1: TOKENIZAÇÃO (MÉTODO SPLIT)
   ========================================================================= */

/**
 * Fase 1: Tokenização (Método Split)
 * Quebra automaticamente o nome do arquivo utilizando `split('-')` como base bruta de análise.
 *
 * @param filename Nome do arquivo (ex: "JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE.mp4")
 * @returns Objeto com lista de tokens brutos e tokens limpos (sem extensão)
 */
export function tokenizeFilename(filename: string): SplitResult {
  if (!filename) {
    return { rawTokens: [], cleanTokens: [] };
  }

  // 1. Divisão bruta utilizando split('-') estritamente conforme requisito
  const rawTokens = filename.split('-');

  // 2. Criação da lista limpa sem a extensão de arquivo no último elemento
  const cleanTokens = rawTokens.map((token, index) => {
    if (index === rawTokens.length - 1) {
      // Remove extensão de arquivo (ex: "WORSHIPWIDE.mp4" -> "WORSHIPWIDE")
      return token.replace(/\.[a-zA-Z0-9]+$/, '').trim();
    }
    return token.trim();
  }).filter(t => t.length > 0);

  return { rawTokens, cleanTokens };
}

/* =========================================================================
   FASE 2: ESTRUTURAÇÃO E VALIDAÇÃO (MÉTODO REGEX)
   ========================================================================= */

/**
 * Fase 2: Estruturação e Validação (Método Regex)
 * Aplica a fórmula Regex atualizada para validar formatos e estruturar blocos contextuais:
 * ^(?:(?P<prefixo>.+?)-)?(?P<resolucao>1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)(?:-(?P<sufixo>.+?))?-WORSHIPWIDE(?:\.\w+)?$
 *
 * @param filename Nome completo do arquivo
 * @returns Blocos estruturados: prefixo, resolucao, sufixo, extensao e validação
 */
export function parseWithRegex(filename: string): RegexParseResult {
  const trimmed = filename.trim();

  // Extração inicial de extensão padrão caso exista
  const extMatch = trimmed.match(/\.([a-zA-Z0-9]+)$/);
  const defaultExt = extMatch ? extMatch[1].toLowerCase() : 'mp4';

  // 1. Tentativa de correspondência com a REGEX CANÔNICA estrita
  const canonicalMatch = trimmed.match(CANONICAL_REGEX);

  if (canonicalMatch && canonicalMatch.groups) {
    const groups = canonicalMatch.groups;
    return {
      isRegexValid: true,
      prefixo: groups.prefixo ? groups.prefixo.trim() : null,
      resolucao: groups.resolucao ? groups.resolucao.toUpperCase().trim() : null,
      sufixo: groups.sufixo ? groups.sufixo.trim() : null,
      extensao: (groups.extensao || defaultExt).toLowerCase(),
      baseName: trimmed,
    };
  }

  // 2. Fallback resiliente para ligeiras variações mantendo rastreabilidade
  const fallbackMatch = trimmed.match(FALLBACK_REGEX);
  if (fallbackMatch && fallbackMatch.groups) {
    const groups = fallbackMatch.groups;
    let res = groups.resolucao ? groups.resolucao.toUpperCase().trim() : null;
    // Normalizar resoluções que possam ter números agregados como 1080P05 -> 1080P
    if (res?.startsWith('1080P')) res = '1080P';
    else if (res?.startsWith('4K')) res = '4K';
    else if (res?.includes('SUPERWIDE')) res = 'SUPER_ULTRAWIDE';
    else if (res?.includes('WIDE')) res = 'ULTRAWIDE';

    return {
      isRegexValid: false,
      prefixo: groups.prefixo ? groups.prefixo.trim() : null,
      resolucao: res,
      sufixo: groups.sufixo ? groups.sufixo.trim() : null,
      extensao: (groups.extensao || defaultExt).toLowerCase(),
      baseName: trimmed,
    };
  }

  // 3. Fallback genérico para arquivos atípicos
  const split = tokenizeFilename(trimmed);
  let detectedRes: string | null = null;
  const resolutionKeywords = ['1080P', '4K', 'SUPER_ULTRAWIDE', 'TRIPLE_ULTRAWIDE', 'ULTRAWIDE'];
  for (const token of split.cleanTokens) {
    const upper = token.toUpperCase();
    if (resolutionKeywords.includes(upper)) {
      detectedRes = upper;
      break;
    }
  }

  return {
    isRegexValid: false,
    prefixo: null,
    resolucao: detectedRes || '1080P',
    sufixo: trimmed.replace(/\.[a-zA-Z0-9]+$/, ''),
    extensao: defaultExt,
    baseName: trimmed,
  };
}

/* =========================================================================
   FASE 3: APRENDIZADO E AGRUPAMENTO (NLP)
   ========================================================================= */

/**
 * Normaliza uma string para comparação léxica (sem acentos e minúsculas)
 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Classifica um termo ou frase individual em uma categoria semântica do NLP
 */
export function classifyTagSemantic(term: string): ClassifiedTag {
  const norm = normalizeText(term);

  // 1. Resolução e âncoras técnicas
  if (
    norm === 'worshipwide' ||
    /^(1080p|4k|super_ultrawide|triple_ultrawide|ultrawide|hd|fhd|uhd)$/i.test(norm)
  ) {
    return { tag: term, categoria: 'tecnico', confianca: 1.0 };
  }

  // 2. Eventos Litúrgicos e de Calendário
  for (const ev of KNOWN_EVENTS) {
    if (norm === ev || norm.includes(ev)) {
      return { tag: term, categoria: 'evento', confianca: 0.95 };
    }
  }

  // 3. Projetos Conhecidos (Prioridade alta sobre descritivos genéricos)
  for (const proj of KNOWN_PROJECTS) {
    if (norm === proj || norm.startsWith(proj)) {
      return { tag: term, categoria: 'projeto', confianca: 0.95 };
    }
  }

  // 4. Conectivos, preposições e modificadores relacionais
  if (STOPWORDS_CONNECTORS.has(norm)) {
    return { tag: term, categoria: 'visual', confianca: 0.9 };
  }

  // 5. Cores e Descritivos Visuais
  for (const col of KNOWN_COLORS) {
    if (norm === col || norm.split(/[\s-]+/).includes(col)) {
      return { tag: term, categoria: 'visual', confianca: 0.92 };
    }
  }

  // 6. Formas e Movimentos Visuais
  for (const shape of KNOWN_VISUAL_SHAPES_AND_MOTIONS) {
    if (norm === shape || norm.includes(shape)) {
      return { tag: term, categoria: 'visual', confianca: 0.88 };
    }
  }

  // 7. Heurística posicional / morfológica:
  // Termos iniciados em maiúscula, não numéricos e não stopwords tendem a ser projetos/temas
  if (
    /^[A-ZÁÉÍÓÚÂÊÔÃÕ][a-zA-Z0-9\s_-]*$/.test(term) &&
    !/^\d+$/.test(term) &&
    !STOPWORDS_CONNECTORS.has(norm)
  ) {
    return { tag: term, categoria: 'projeto', confianca: 0.75 };
  }

  return { tag: term, categoria: 'visual', confianca: 0.6 };
}

/**
 * Extrai tags contextuais estruturadas a partir dos blocos da Regex e do Split
 */
export function extractStructuredTags(
  splitResult: SplitResult,
  regexResult: RegexParseResult,
): {
  tagsExtraidas: string[];
  tagsClassificadas: {
    projeto: string[];
    evento: string[];
    visual: string[];
    tecnico: string[];
  };
} {
  const tagsSet = new Set<string>();

  // Coleta tags a partir do prefixo (ex: "JESUS-Moss" -> ["JESUS", "Moss"])
  if (regexResult.prefixo) {
    regexResult.prefixo.split('-').forEach(p => {
      const clean = p.trim();
      if (clean) tagsSet.add(clean);
    });
  }

  // Coleta tags a partir do sufixo (ex: "Easter-Páscoa" ou "Glass-Vertical-Lines-Blue")
  if (regexResult.sufixo) {
    // Detecta compostos conhecidos como "Vertical-Lines"
    const suffix = regexResult.sufixo;
    const parts = suffix.split('-');

    let i = 0;
    while (i < parts.length) {
      const p = parts[i].trim();
      const nextP = parts[i + 1]?.trim();

      // Verifica bi-grams conhecidos (ex: "Vertical-Lines", "Arches-Down", "Navy-Blue")
      if (nextP) {
        const compound = `${p}-${nextP}`;
        const normCompound = normalizeText(compound);
        if (
          KNOWN_VISUAL_SHAPES_AND_MOTIONS.has(normCompound) ||
          KNOWN_COLORS.has(normCompound) ||
          KNOWN_PROJECTS.has(normCompound) ||
          KNOWN_EVENTS.has(normCompound)
        ) {
          tagsSet.add(compound);
          i += 2;
          continue;
        }
      }

      if (p) tagsSet.add(p);
      i++;
    }
  }

  // Incorpora tokens limpos do Split que não sejam resolução nem WORSHIPWIDE
  for (const token of splitResult.cleanTokens) {
    const upper = token.toUpperCase();
    if (upper === 'WORSHIPWIDE') continue;
    if (upper === regexResult.resolucao) continue;
    tagsSet.add(token);
  }

  const tagsList = Array.from(tagsSet);
  const classificadas = {
    projeto: [] as string[],
    evento: [] as string[],
    visual: [] as string[],
    tecnico: [] as string[],
  };

  for (const tag of tagsList) {
    const cl = classifyTagSemantic(tag);
    classificadas[cl.categoria].push(tag);
  }

  return {
    tagsExtraidas: tagsList,
    tagsClassificadas: classificadas,
  };
}

/**
 * Identifica e consolida o Nome Principal com base no contexto Regex e NLP
 */
export function determineNomePrincipal(
  regexResult: RegexParseResult,
  tagsClassificadas: {
    projeto: string[];
    evento: string[];
    visual: string[];
    tecnico: string[];
  },
  splitResult: SplitResult,
): string {
  // 1. Se existir prefixo estruturado (ex: "JESUS-Moss" ou "ELE-VIVE-Moss")
  if (regexResult.prefixo) {
    // Normaliza prefixo substituindo traços por espaços para leitura natural
    const cleanPrefix = regexResult.prefixo
      .replace(/_/g, ' ')
      .replace(/-/g, ' ')
      .trim();
    if (cleanPrefix) return cleanPrefix;
  }

  // 2. Se a resolução está no início e temos o sufixo (ex: "1080P-Glass-Vertical-Lines-Blue-WORSHIPWIDE")
  const validProjects = tagsClassificadas.projeto.filter(
    (p) => !STOPWORDS_CONNECTORS.has(normalizeText(p)) && p.length > 2,
  );

  if (validProjects.length > 0) {
    // Retorna o projeto principal encontrado
    const proj = validProjects[0].replace(/_/g, ' ').replace(/-/g, ' ');
    // Se houver um segundo projeto/sub-tema relevante ligado (ex: "Glass" e "Cross")
    if (validProjects.length > 1 && validProjects[1].length > 2) {
      const second = validProjects[1].replace(/_/g, ' ').replace(/-/g, ' ');
      if (['Cross', 'Lines', 'Box', 'Moss', 'Smoke'].includes(second)) {
        return `${proj} ${second}`;
      }
    }
    return proj;
  }

  // 3. Se temos o sufixo, extrai o primeiro bloco temático substantivo
  if (regexResult.sufixo) {
    const parts = regexResult.sufixo.split('-').map((p) => p.trim());
    const validPart = parts.find(
      (p) => !STOPWORDS_CONNECTORS.has(normalizeText(p)) && !KNOWN_COLORS.has(normalizeText(p)) && p.length > 2,
    );
    if (validPart) {
      return validPart;
    }
  }

  // 4. Fallback pelo split
  const candidate = splitResult.cleanTokens.find((t) => {
    const u = t.toUpperCase();
    const n = normalizeText(t);
    return (
      u !== 'WORSHIPWIDE' &&
      u !== regexResult.resolucao &&
      !STOPWORDS_CONNECTORS.has(n) &&
      t.length > 2
    );
  });

  return candidate || 'Video Sem Nome';
}

/**
 * Gera a Categoria de Agrupamento Inteligente (Clustering) combinando
 * afinidade semântica de Projeto, Evento e Família Visual.
 */
export function determineCategoriaAgrupamento(
  nomePrincipal: string,
  tagsClassificadas: {
    projeto: string[];
    evento: string[];
    visual: string[];
    tecnico: string[];
  },
): string {
  const normNome = normalizeText(nomePrincipal);

  // 1. Agrupamento por Evento quando presente (ex: Páscoa / Easter)
  if (tagsClassificadas.evento.length > 0) {
    const ev = tagsClassificadas.evento.map(e => e.trim()).join(' / ');
    return `${nomePrincipal} - ${ev}`;
  }

  // 2. Agrupamentos temáticos específicos conhecidos
  if (normNome.includes('jesus') || normNome.includes('ele vive')) {
    return 'Coleção JESUS & Cruz';
  }

  if (normNome.includes('glass')) {
    const hasLines = tagsClassificadas.visual.some(v => normalizeText(v).includes('line'));
    return hasLines ? 'Glass - Vertical Lines' : 'Glass Collection';
  }

  if (normNome.includes('brushstrokes')) {
    const hasBars = tagsClassificadas.visual.some(v => normalizeText(v).includes('bar'));
    return hasBars ? 'Brushstrokes - Bars' : 'Brushstrokes';
  }

  if (normNome.includes('smoke') || normNome.includes('colorful smoke')) {
    const hasArches = tagsClassificadas.visual.some(v => normalizeText(v).includes('arch'));
    return hasArches ? 'Colorful Smoke - Arches' : 'Colorful Smoke';
  }

  if (normNome.includes('cross') || normNome.includes('cruz')) {
    return 'Cruzes & Silhuetas';
  }

  if (normNome.includes('contador') || normNome.includes('countdown') || normNome.includes('coutdown')) {
    return 'Contadores & Countdowns';
  }

  // 3. Agrupamento por Sub-estilo visual característico quando relevante
  const keyVisual = tagsClassificadas.visual.find(v => {
    const nv = normalizeText(v);
    return (
      nv.includes('line') ||
      nv.includes('bar') ||
      nv.includes('arc') ||
      nv.includes('tunnel') ||
      nv.includes('circle') ||
      nv.includes('gradient') ||
      nv.includes('ribbon')
    );
  });

  if (keyVisual) {
    const cleanVis = keyVisual.replace(/-/g, ' ');
    return `${nomePrincipal} - ${cleanVis}`;
  }

  // 4. Agrupamento pelo Projeto Principal
  return nomePrincipal;
}

/**
 * Processador central de um único arquivo de vídeo através de todas as fases
 */
export function processSingleVideo(
  filename: string,
  extra: { id?: string; userId?: string } = {},
): VideoMetadataEntity {
  // Fase 1: Tokenização (Split)
  const splitResult = tokenizeFilename(filename);

  // Fase 2: Estruturação e Validação (Regex)
  const regexResult = parseWithRegex(filename);

  // Fase 3: Aprendizado e Agrupamento (NLP)
  const { tagsExtraidas, tagsClassificadas } = extractStructuredTags(splitResult, regexResult);
  const nomePrincipal = determineNomePrincipal(regexResult, tagsClassificadas, splitResult);
  const categoriaAgrupamento = determineCategoriaAgrupamento(nomePrincipal, tagsClassificadas);

  return {
    id: extra.id,
    userId: extra.userId,
    nomeArquivo: filename,
    nomePrincipal,
    formatoResolucao: regexResult.resolucao || '1080P',
    tagsExtraidas,
    tagsClassificadas,
    categoriaAgrupamento,
    extensao: regexResult.extensao,
    prefixo: regexResult.prefixo,
    sufixo: regexResult.sufixo,
    isRegexValid: regexResult.isRegexValid,
    tokensBrutos: splitResult.rawTokens,
  };
}

/* =========================================================================
   FASE 4: PERSISTÊNCIA NO BANCO DE DADOS
   ========================================================================= */

/**
 * Fase 4: Persistência no Banco de Dados
 * Mapeia os dados consolidados e salva os registros no banco SQLite contendo
 * as entidades: Nome_Principal, Formato_Resolucao, Tags_Extraidas,
 * Categoria_Agrupamento e Extensao.
 */
export function persistVideoPipelineEntities(
  userId: string,
  entities: VideoMetadataEntity[],
): { count: number; ok: boolean } {
  if (entities.length === 0) return { count: 0, ok: true };

  const insertPipeline = db.prepare(`
    INSERT INTO video_pipeline_metadata (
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
      processed_at          = unixepoch();
  `);

  const updateVideos = db.prepare(`
    UPDATE videos SET
      nome_principal        = ?,
      formato_resolucao     = ?,
      tags_extraidas        = ?,
      categoria_agrupamento = ?,
      extensao              = ?
    WHERE user_id = ? AND id = ?;
  `);

  const updateVideosByName = db.prepare(`
    UPDATE videos SET
      nome_principal        = ?,
      formato_resolucao     = ?,
      tags_extraidas        = ?,
      categoria_agrupamento = ?,
      extensao              = ?
    WHERE user_id = ? AND name = ?;
  `);

  const tx = db.transaction(() => {
    for (const ent of entities) {
      const videoId = ent.id || `virtual_${ent.nomeArquivo}`;
      const tagsJson = JSON.stringify(ent.tagsExtraidas);
      const tagsClassJson = JSON.stringify(ent.tagsClassificadas);

      insertPipeline.run(
        userId,
        videoId,
        ent.nomeArquivo,
        ent.nomePrincipal,
        ent.formatoResolucao,
        tagsJson,
        tagsClassJson,
        ent.categoriaAgrupamento,
        ent.extensao,
        ent.prefixo,
        ent.sufixo,
        ent.isRegexValid ? 1 : 0,
      );

      if (ent.id) {
        updateVideos.run(
          ent.nomePrincipal,
          ent.formatoResolucao,
          tagsJson,
          ent.categoriaAgrupamento,
          ent.extensao,
          userId,
          ent.id,
        );
      } else {
        updateVideosByName.run(
          ent.nomePrincipal,
          ent.formatoResolucao,
          tagsJson,
          ent.categoriaAgrupamento,
          ent.extensao,
          userId,
          ent.nomeArquivo,
        );
      }
    }
  });

  tx();
  logger.info('Pipeline metadata persisted successfully', { userId, count: entities.length });
  return { count: entities.length, ok: true };
}

/**
 * Executa o Pipeline completo para todos os vídeos de um usuário cadastrados no banco
 */
export function runPipelineForUser(userId: string): {
  total: number;
  validRegex: number;
  invalidRegex: number;
  clustersCount: number;
  results: VideoMetadataEntity[];
} {
  const rows = db
    .prepare('SELECT id, name FROM videos WHERE user_id = ?')
    .all(userId) as Array<{ id: string; name: string }>;

  logger.info('Running pipeline for user', { userId, videoCount: rows.length });

  const processedList: VideoMetadataEntity[] = rows.map(r =>
    processSingleVideo(r.name, { id: r.id, userId }),
  );

  persistVideoPipelineEntities(userId, processedList);

  const validRegex = processedList.filter(p => p.isRegexValid).length;
  const uniqueClusters = new Set(processedList.map(p => p.categoriaAgrupamento)).size;

  return {
    total: processedList.length,
    validRegex,
    invalidRegex: processedList.length - validRegex,
    clustersCount: uniqueClusters,
    results: processedList,
  };
}

export interface CorpusEnhancementResult {
  runId: number;
  triggerType: string;
  totalVideosProcessed: number;
  totalUsersProcessed: number;
  clustersCount: number;
  topNamesCount: number;
  durationMs: number;
  topNames: Array<{ name: string; count: number }>;
  topClusters: Array<{ cluster: string; count: number }>;
}

/**
 * Aprimoramento Global Noturno (Scheduler):
 * Executa o Pipeline em todo o corpus de vídeos, aprimorando agrupamentos,
 * nomes mais recorrentes e persistindo métricas na tabela pipeline_scheduler_runs.
 */
export function runCorpusEnhancement(
  triggerType: 'SCHEDULED_MIDNIGHT' | 'MANUAL' | 'INITIAL' = 'SCHEDULED_MIDNIGHT',
): CorpusEnhancementResult {
  const startedAt = Math.floor(Date.now() / 1000);
  const startTimeMs = Date.now();

  logger.info('Iniciando Aprimoramento Global do Pipeline (Scheduler)', { triggerType, startedAt });

  // Inserir registro inicial da execução
  const initRun = db.prepare(`
    INSERT INTO pipeline_scheduler_runs (
      started_at, status, trigger_type, videos_processed, clusters_count, top_names_count, duration_ms
    ) VALUES (?, 'RUNNING', ?, 0, 0, 0, 0)
  `).run(startedAt, triggerType);

  const runId = Number(initRun.lastInsertRowid);

  try {
    const users = db.prepare('SELECT DISTINCT user_id FROM videos').all() as Array<{ user_id: string }>;

    let totalVideos = 0;
    const allClusters = new Set<string>();

    for (const { user_id } of users) {
      const res = runPipelineForUser(user_id);
      totalVideos += res.total;
      res.results.forEach((r) => allClusters.add(r.categoriaAgrupamento));
    }

    // Top nomes recorrentes consolidados
    const topNamesRows = db.prepare(`
      SELECT nome_principal, COUNT(*) as count
      FROM video_pipeline_metadata
      WHERE nome_principal IS NOT NULL AND nome_principal != ''
      GROUP BY nome_principal
      ORDER BY count DESC
      LIMIT 16
    `).all() as Array<{ nome_principal: string; count: number }>;

    // Top clusters consolidados
    const topClustersRows = db.prepare(`
      SELECT categoria_agrupamento, COUNT(*) as count
      FROM video_pipeline_metadata
      GROUP BY categoria_agrupamento
      ORDER BY count DESC
      LIMIT 16
    `).all() as Array<{ categoria_agrupamento: string; count: number }>;

    const durationMs = Date.now() - startTimeMs;
    const finishedAt = Math.floor(Date.now() / 1000);

    const summary = {
      totalVideos,
      usersCount: users.length,
      clustersCount: allClusters.size,
      topNames: topNamesRows.map((r) => ({ name: r.nome_principal, count: r.count })),
      topClusters: topClustersRows.map((r) => ({ cluster: r.categoria_agrupamento, count: r.count })),
    };

    // Atualiza registro com sucesso
    db.prepare(`
      UPDATE pipeline_scheduler_runs SET
        finished_at      = ?,
        status           = 'SUCCESS',
        videos_processed = ?,
        clusters_count   = ?,
        top_names_count  = ?,
        duration_ms      = ?,
        summary_json     = ?
      WHERE id = ?
    `).run(
      finishedAt,
      totalVideos,
      allClusters.size,
      topNamesRows.length,
      durationMs,
      JSON.stringify(summary),
      runId,
    );

    logger.info('Aprimoramento Global do Pipeline concluído com sucesso', {
      runId,
      triggerType,
      totalVideos,
      clustersCount: allClusters.size,
      durationMs,
    });

    return {
      runId,
      triggerType,
      totalVideosProcessed: totalVideos,
      totalUsersProcessed: users.length,
      clustersCount: allClusters.size,
      topNamesCount: topNamesRows.length,
      durationMs,
      topNames: summary.topNames,
      topClusters: summary.topClusters,
    };
  } catch (err: any) {
    const durationMs = Date.now() - startTimeMs;
    const finishedAt = Math.floor(Date.now() / 1000);
    const errorMessage = err?.message || String(err);

    db.prepare(`
      UPDATE pipeline_scheduler_runs SET
        finished_at   = ?,
        status        = 'ERROR',
        duration_ms   = ?,
        error_message = ?
      WHERE id = ?
    `).run(finishedAt, durationMs, errorMessage, runId);

    logger.error('Erro durante o Aprimoramento Global do Pipeline (Scheduler)', {
      runId,
      triggerType,
      error: errorMessage,
    });

    throw err;
  }
}
