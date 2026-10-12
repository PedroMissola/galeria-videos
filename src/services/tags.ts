import { DriveVideo } from '../types';
import { formatBytes } from './drive';

export interface VideoTag {
  tag: string;
  count: number;
}

export interface VideoGroup {
  id: string;
  name: string;
  count: number;
  totalSizeBytes: number;
  totalSizeFormatted: string;
  videos: DriveVideo[];
}

/* =========================================================================
   1. REGEX CANÔNICA DO NOVO PIPELINE & FALLBACK RESILIENTE
   ========================================================================= */

export const CANONICAL_REGEX =
  /^(?:(?<prefixo>.+?)-)?(?<resolucao>1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)(?:-(?<sufixo>.+?))?-WORSHIPWIDE(?:\.(?<extensao>\w+))?$/i;

const FALLBACK_REGEX =
  /^(?:(?<prefixo>.+?)-)?(?<resolucao>1080P\d*|4K\d*|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE|SUPERWIDE\d*|WIDE\d*)(?:-(?<sufixo>.+?))?-(?:WORSHIPWIDE|Worshipwide)(?:[_-]\d+)?(?:\.(?<extensao>\w+))?$/i;

const STOPWORDS_CONNECTORS = new Set([
  'with', 'and', 'or', 'without', 'down', 'up', 'from', 'for', 'of', 'in', 'to', 'by', 'on', 'at',
  'video', 'videos', 'fundo', 'fundos', 'worshipwide'
]);

/**
 * Extrai o formato de resolução do novo Pipeline para um vídeo
 */
export function getPipelineResolution(v: DriveVideo): string {
  if (v.formatoResolucao) return v.formatoResolucao.toUpperCase();

  const m = v.name.match(CANONICAL_REGEX) || v.name.match(FALLBACK_REGEX);
  if (m && m.groups?.resolucao) {
    let r = m.groups.resolucao.toUpperCase();
    if (r.startsWith('1080P')) return '1080P';
    if (r.startsWith('4K')) return '4K';
    if (r.includes('SUPERWIDE')) return 'SUPER_ULTRAWIDE';
    if (r.includes('WIDE')) return 'ULTRAWIDE';
    if (r.includes('9:16') || r.includes('9-16') || r.includes('VERTICAL')) return '9:16';
    if (r.includes('1:1') || r.includes('1-1') || r.includes('QUADRADO')) return '1:1';
    if (r.includes('4:3') || r.includes('4-3')) return '4:3';
    return r;
  }

  // Fallback para flags booleanas e aspect ratio
  if (v.isVertical || v.aspectRatioLabel?.includes('9:16')) return '9:16';
  if (v.isSquare || v.aspectRatioLabel?.includes('1:1')) return '1:1';
  if (v.is4_3 || v.aspectRatioLabel?.includes('4:3')) return '4:3';
  if (v.isUltrawide) return 'ULTRAWIDE';
  if (v.is4K) return '4K';
  if (v.is1080p) return '1080P';
  return '1080P';
}

/**
 * Extrai o nome principal do novo Pipeline para um vídeo
 */
export function getPipelinePrincipalName(v: DriveVideo): string {
  if (v.nomePrincipal && v.nomePrincipal.trim()) {
    return v.nomePrincipal.trim();
  }

  const m = v.name.match(CANONICAL_REGEX) || v.name.match(FALLBACK_REGEX);
  if (m && m.groups) {
    if (m.groups.prefixo) {
      return m.groups.prefixo.replace(/[_-]/g, ' ').trim();
    }
    if (m.groups.sufixo) {
      const parts = m.groups.sufixo.split('-').map((p) => p.trim());
      const firstValid = parts.find((p) => !STOPWORDS_CONNECTORS.has(p.toLowerCase()) && p.length > 2);
      if (firstValid) return firstValid;
    }
  }

  // Fallback via Split
  const tokens = v.name.replace(/\.[a-zA-Z0-9]+$/, '').split('-');
  const candidate = tokens.find((t) => {
    const u = t.toUpperCase();
    const l = t.toLowerCase();
    return u !== 'WORSHIPWIDE' && !/^(1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)$/i.test(u) && !STOPWORDS_CONNECTORS.has(l) && t.length > 2;
  });

  return candidate || 'Video';
}

/**
 * Limpa o título do vídeo para exibição natural
 */
export function cleanVideoTitle(fileName: string): string {
  let cleaned = fileName.replace(/\.[a-zA-Z0-9]+$/, '');
  cleaned = cleaned.replace(/-(?:WORSHIPWIDE|Worshipwide)(?:[_-]\d+)?$/i, '');
  cleaned = cleaned.replace(/^(1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)-/i, '');
  cleaned = cleaned.replace(/-(1080P|4K|SUPER_ULTRAWIDE|TRIPLE_ULTRAWIDE|ULTRAWIDE)-/i, ' - ');
  cleaned = cleaned.replace(/[-_]+/g, ' ').trim();
  return cleaned || fileName;
}

/* =========================================================================
   2. EXTRAÇÃO DOS NOMES MAIS RECORRENTES (DO NOVO PIPELINE)
   ========================================================================= */

/**
 * Extrai e ranqueia os Nomes Mais Recorrentes (Projetos e Temas Principais)
 * derivados diretamente das análises e classificações do novo Pipeline.
 */
export function extractTopVideoTags(videos: DriveVideo[], maxTags = 14): VideoTag[] {
  if (videos.length === 0) return [];

  const nameCounts = new Map<string, number>();

  for (const v of videos) {
    // 1. Prioridade máxima: Nome Principal do Pipeline
    const pName = getPipelinePrincipalName(v);
    if (pName && pName.length > 2 && !STOPWORDS_CONNECTORS.has(pName.toLowerCase())) {
      nameCounts.set(pName, (nameCounts.get(pName) || 0) + 1);
    }

    // 2. Tags extraídas do pipeline se existirem
    if (v.tagsExtraidas && Array.isArray(v.tagsExtraidas)) {
      for (const t of v.tagsExtraidas) {
        const tClean = t.trim();
        const tLower = tClean.toLowerCase();
        if (
          tClean.length > 2 &&
          !STOPWORDS_CONNECTORS.has(tLower) &&
          !/^(1080p|4k|super_ultrawide|triple_ultrawide|ultrawide|worshipwide)$/i.test(tLower) &&
          tClean !== pName
        ) {
          nameCounts.set(tClean, (nameCounts.get(tClean) || 0) + 1);
        }
      }
    }
  }

  // Filtrar nomes que aparecem apenas 1 vez se houver amostra grande
  const minCount = videos.length > 30 ? 2 : 1;

  const sorted = Array.from(nameCounts.entries())
    .filter(([_, count]) => count >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxTags);

  return sorted.map(([tag, count]) => ({
    tag,
    count,
  }));
}

/* =========================================================================
   3. AGRUPAMENTO INTELIGENTE POR TEMA / CLUSTERING (DO NOVO PIPELINE)
   ========================================================================= */

/**
 * Agrupa os vídeos usando a Categoria de Agrupamento Inteligente do novo Pipeline.
 */
export function groupVideosByCleanTheme(videos: DriveVideo[]): VideoGroup[] {
  if (videos.length === 0) return [];

  const groupsMap = new Map<string, DriveVideo[]>();

  for (const v of videos) {
    // Prioriza categoria_agrupamento do Pipeline
    let cat = v.categoriaAgrupamento;
    if (!cat) {
      cat = getPipelinePrincipalName(v);
    }

    if (!groupsMap.has(cat)) {
      groupsMap.set(cat, []);
    }
    groupsMap.get(cat)!.push(v);
  }

  return Array.from(groupsMap.entries())
    .map(([name, vids]) => {
      const totalSize = vids.reduce((sum, v) => sum + (v.sizeBytes || 0), 0);
      return {
        id: name.toLowerCase().replace(/[\s/]+/g, '-'),
        name,
        count: vids.length,
        totalSizeBytes: totalSize,
        totalSizeFormatted: formatBytes(totalSize),
        videos: vids,
      };
    })
    .sort((a, b) => b.count - a.count);
}

/**
 * Agrupa vídeos por Subpasta
 */
export function groupVideosByFolder(videos: DriveVideo[]): VideoGroup[] {
  const map = new Map<string, DriveVideo[]>();

  for (const video of videos) {
    const folder = video.folderPath || 'FUNDOS';
    if (!map.has(folder)) {
      map.set(folder, []);
    }
    map.get(folder)!.push(video);
  }

  return Array.from(map.entries())
    .map(([folder, vids]) => {
      const totalSize = vids.reduce((sum, v) => sum + (v.sizeBytes || 0), 0);
      return {
        id: folder,
        name: folder,
        count: vids.length,
        totalSizeBytes: totalSize,
        totalSizeFormatted: formatBytes(totalSize),
        videos: vids,
      };
    })
    .sort((a, b) => b.count - a.count);
}

/* =========================================================================
   4. AGRUPAMENTO POR FORMATOS (DO NOVO PIPELINE)
   ========================================================================= */

/**
 * Agrupa vídeos pelos formatos de resolução oficiais do novo Pipeline:
 * 1080P, 4K, SUPER_ULTRAWIDE, TRIPLE_ULTRAWIDE e ULTRAWIDE
 */
export function groupVideosByResolution(videos: DriveVideo[]): VideoGroup[] {
  const map = new Map<string, DriveVideo[]>();

  const getFormatDisplayLabel = (format: string): string => {
    switch (format.toUpperCase()) {
      case '1080P':
        return '1080P Full HD';
      case '4K':
        return '4K UHD';
      case 'SUPER_ULTRAWIDE':
        return 'Super Ultrawide (32:9)';
      case 'TRIPLE_ULTRAWIDE':
        return 'Triple Ultrawide (48:9)';
      case 'ULTRAWIDE':
        return 'Ultrawide (21:9)';
      default:
        return format;
    }
  };

  for (const video of videos) {
    const res = getPipelineResolution(video);
    const label = getFormatDisplayLabel(res);

    if (!map.has(label)) {
      map.set(label, []);
    }
    map.get(label)!.push(video);
  }

  return Array.from(map.entries())
    .map(([label, vids]) => {
      const totalSize = vids.reduce((sum, v) => sum + (v.sizeBytes || 0), 0);
      return {
        id: label.toLowerCase().replace(/[\s():/]+/g, '-'),
        name: label,
        count: vids.length,
        totalSizeBytes: totalSize,
        totalSizeFormatted: formatBytes(totalSize),
        videos: vids,
      };
    })
    .sort((a, b) => b.count - a.count);
}
