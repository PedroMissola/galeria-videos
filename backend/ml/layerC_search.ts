import type { FunctionalCategory, VideoLanguage } from './layerB_classifier.js';
import { stripDiacritics, type TechnicalFormat, type TechnicalQuality } from './preprocess.js';

export interface CatalogVideoRecord {
  id: string;
  raw_name: string;
  clean_name: string;
  theme_stem: string;
  status: 'valid' | 'corrupted';
  resolution: string;
  width: number;
  height: number;
  aspect_ratio: number | null;
  format: TechnicalFormat;
  quality: TechnicalQuality;
  family: string;
  subfamily: string;
  functional_category: FunctionalCategory;
  category_confidence: number;
  colors: string[];
  modifiers: string[];
  language: VideoLanguage;
  name_format_mismatch: boolean;
  mismatch_reason: string | null;
}

export interface SearchFacetsFilter {
  format?: string;
  quality?: string;
  functional_category?: string;
  family?: string;
  subfamily?: string;
  color?: string;
  language?: string;
  status?: 'valid' | 'corrupted' | 'all';
}

export interface HybridSearchResult {
  total: number;
  query: string;
  expanded_terms: string[];
  facets: {
    formats: Record<string, number>;
    qualities: Record<string, number>;
    categories: Record<string, number>;
    colors: Record<string, number>;
    languages: Record<string, number>;
  };
  families: Array<{
    family: string;
    count: number;
    subfamilies: Record<string, number>;
    items: Array<CatalogVideoRecord & { score: number }>;
  }>;
  items: Array<CatalogVideoRecord & { score: number }>;
}

export const BILINGUAL_SYNONYMS: Record<string, string[]> = {
  dourado: ['gold', 'golden', 'yellow-gold', 'amber'],
  gold: ['dourado', 'golden', 'yellow-gold'],
  golden: ['dourado', 'gold', 'yellow-gold'],
  azul: ['blue', 'navy-blue', 'sky-blue', 'bluish', 'slate-gray-blue'],
  blue: ['azul', 'navy-blue', 'sky-blue', 'bluish'],
  verde: ['green', 'greenish', 'moss', 'teal'],
  green: ['verde', 'greenish', 'moss'],
  vermelho: ['red', 'red-hot', 'reddish'],
  red: ['vermelho', 'red-hot', 'reddish'],
  amarelo: ['yellow', 'yellow-gold', 'amber'],
  yellow: ['amarelo', 'yellow-gold'],
  roxo: ['purple', 'violet'],
  purple: ['roxo', 'violet'],
  laranja: ['orange', 'amber'],
  orange: ['laranja'],
  preto: ['black', 'black-and-white', 'dark'],
  black: ['preto', 'black-and-white'],
  branco: ['white', 'black-and-white', 'light'],
  white: ['branco', 'black-and-white'],
  cinza: ['gray', 'grey', 'slate-gray-blue'],
  gray: ['cinza', 'grey'],
  marrom: ['brown', 'terra', 'taupe', 'sand'],
  brown: ['marrom', 'terra', 'taupe'],
  rosa: ['pink'],
  bege: ['beige', 'sand', 'taupe'],
  contagem: ['countdown', 'contador', '5min', 'timer'],
  contador: ['countdown', 'contagem', '5min', 'timer'],
  countdown: ['contagem', 'contador', 'timer'],
  pascoa: ['easter', 'ele-vive', 'crown-of-thorns', 'cross', 'jesus'],
  easter: ['pascoa', 'cross', 'jesus'],
  natal: ['christmas'],
  christmas: ['natal'],
  ceia: ['santa-ceia', 'pao', 'vinho', 'meu-corpo', 'meu-sangue'],
  pao: ['santa-ceia', 'bread'],
  vinho: ['santa-ceia', 'wine'],
  cruz: ['cross'],
  cross: ['cruz'],
  bemvindo: ['bem-vindo', 'welcome'],
  welcome: ['bem-vindo'],
  transicao: ['transition'],
  transition: ['transicao'],
  linhas: ['lines'],
  lines: ['linhas'],
  vidro: ['glass'],
  glass: ['vidro'],
  nuvens: ['clouds'],
  clouds: ['nuvens'],
  estrelas: ['stars'],
  stars: ['estrelas'],
};

function tokenizeText(raw: string): string[] {
  return stripDiacritics(raw)
    .toLowerCase()
    .split(/[\s._\-/\\,()[\]{}]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function buildCharSubwordVector(text: string): Map<string, number> {
  const tokens = tokenizeText(text);
  const vec = new Map<string, number>();
  for (const tok of tokens) {
    const padded = `^${tok}$`;
    for (let n = 3; n <= 4; n += 1) {
      if (padded.length >= n) {
        for (let i = 0; i <= padded.length - n; i += 1) {
          const g = padded.slice(i, i + n);
          vec.set(g, (vec.get(g) || 0) + 1);
        }
      }
    }
  }
  let normSq = 0;
  for (const v of vec.values()) normSq += v * v;
  const norm = Math.sqrt(normSq) || 1;
  for (const [k, v] of vec.entries()) vec.set(k, v / norm);
  return vec;
}

function subwordCosine(a: Map<string, number>, b: Map<string, number>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [k, v] of small.entries()) {
    const other = large.get(k);
    if (other !== undefined) dot += v * other;
  }
  return dot;
}

export class HybridSearchEngine {
  private readonly items: CatalogVideoRecord[];
  private readonly docTokens: string[][];
  private readonly docSubwordVecs: Map<string, number>[];
  private readonly docFreq = new Map<string, number>();
  private readonly avgDocLen: number;

  constructor(items: CatalogVideoRecord[]) {
    this.items = items;
    this.docTokens = [];
    this.docSubwordVecs = [];

    let totalLen = 0;
    for (const item of items) {
      const searchable = [
        item.clean_name,
        item.family,
        item.subfamily,
        item.functional_category,
        item.colors.join(' '),
        item.modifiers.join(' '),
        item.format,
        item.quality,
        item.language,
      ].join(' ');

      const tokens = tokenizeText(searchable);
      this.docTokens.push(tokens);
      totalLen += tokens.length;

      const unique = new Set(tokens);
      for (const t of unique) {
        this.docFreq.set(t, (this.docFreq.get(t) || 0) + 1);
      }

      this.docSubwordVecs.push(
        buildCharSubwordVector(
          `${item.clean_name} ${item.family} ${item.subfamily} ${item.colors.join(' ')}`,
        ),
      );
    }

    this.avgDocLen = items.length > 0 ? totalLen / items.length : 1;
  }

  expandQueryTerms(query: string): { baseTokens: string[]; expandedTokens: string[] } {
    const baseTokens = tokenizeText(query);
    const expanded = new Set<string>(baseTokens);

    for (const tok of baseTokens) {
      const syns = BILINGUAL_SYNONYMS[tok];
      if (syns) {
        for (const s of syns) {
          for (const sub of tokenizeText(s)) {
            expanded.add(sub);
          }
        }
      }
    }

    return {
      baseTokens,
      expandedTokens: Array.from(expanded),
    };
  }

  private matchesFilters(item: CatalogVideoRecord, filters: SearchFacetsFilter): boolean {
    const statusTarget = filters.status ?? 'valid';
    if (statusTarget !== 'all' && item.status !== statusTarget) return false;
    if (filters.format && filters.format !== 'all' && item.format.toLowerCase() !== filters.format.toLowerCase()) {
      return false;
    }
    if (filters.quality && filters.quality !== 'all' && item.quality.toLowerCase() !== filters.quality.toLowerCase()) {
      return false;
    }
    if (
      filters.functional_category &&
      filters.functional_category !== 'all' &&
      item.functional_category.toLowerCase() !== filters.functional_category.toLowerCase()
    ) {
      return false;
    }
    if (filters.family && filters.family !== 'all' && item.family.toLowerCase() !== filters.family.toLowerCase()) {
      return false;
    }
    if (
      filters.subfamily &&
      filters.subfamily !== 'all' &&
      item.subfamily.toLowerCase() !== filters.subfamily.toLowerCase()
    ) {
      return false;
    }
    if (filters.language && filters.language !== 'all' && item.language.toLowerCase() !== filters.language.toLowerCase()) {
      return false;
    }
    if (filters.color && filters.color !== 'all') {
      const targetColor = stripDiacritics(filters.color).toLowerCase();
      const colorMatch = item.colors.some((c) => stripDiacritics(c).toLowerCase().includes(targetColor));
      if (!colorMatch) return false;
    }
    return true;
  }

  private bm25Score(docIdx: number, queryTerms: string[]): number {
    const tokens = this.docTokens[docIdx];
    const dl = tokens.length || 1;
    const k1 = 1.5;
    const b = 0.75;
    const N = this.items.length || 1;

    const tfMap = new Map<string, number>();
    for (const t of tokens) tfMap.set(t, (tfMap.get(t) || 0) + 1);

    let score = 0;
    for (const term of queryTerms) {
      const tf = tfMap.get(term) || 0;
      if (tf === 0) continue;
      const df = this.docFreq.get(term) || 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const num = tf * (k1 + 1);
      const den = tf + k1 * (1 - b + (b * dl) / this.avgDocLen);
      score += idf * (num / den);
    }
    return score;
  }

  search(
    query: string,
    filters: SearchFacetsFilter = {},
    limit = 60,
  ): HybridSearchResult {
    const cleanQuery = query.trim();
    const { baseTokens, expandedTokens } = this.expandQueryTerms(cleanQuery);
    const expandedQueryVec = buildCharSubwordVector(expandedTokens.join(' '));

    const scored: Array<CatalogVideoRecord & { score: number }> = [];

    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i];
      if (!this.matchesFilters(item, filters)) continue;

      if (baseTokens.length === 0) {
        scored.push({ ...item, score: 1 });
        continue;
      }

      const bm25 = this.bm25Score(i, expandedTokens);
      const subSim = subwordCosine(expandedQueryVec, this.docSubwordVecs[i]);

      // Exact/synonym token match bonus
      const docSet = new Set(this.docTokens[i]);
      let hitCount = 0;
      for (const tok of baseTokens) {
        const syns = [tok, ...(BILINGUAL_SYNONYMS[tok] || []).flatMap(tokenizeText)];
        if (syns.some((s) => docSet.has(s))) hitCount += 1;
      }

      const hybridScore = bm25 * 0.75 + subSim * 3.5 + hitCount * 1.25;
      if (hitCount > 0 || bm25 > 0.25 || subSim >= 0.34) {
        scored.push({ ...item, score: Number(hybridScore.toFixed(3)) });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.clean_name.localeCompare(b.clean_name));

    const facets: HybridSearchResult['facets'] = {
      formats: {},
      qualities: {},
      categories: {},
      colors: {},
      languages: {},
    };

    const familyMap = new Map<
      string,
      {
        family: string;
        count: number;
        subfamilies: Record<string, number>;
        items: Array<CatalogVideoRecord & { score: number }>;
      }
    >();

    for (const item of scored) {
      facets.formats[item.format] = (facets.formats[item.format] || 0) + 1;
      facets.qualities[item.quality] = (facets.qualities[item.quality] || 0) + 1;
      facets.categories[item.functional_category] =
        (facets.categories[item.functional_category] || 0) + 1;
      facets.languages[item.language] = (facets.languages[item.language] || 0) + 1;
      for (const c of item.colors) {
        facets.colors[c] = (facets.colors[c] || 0) + 1;
      }

      let famGroup = familyMap.get(item.family);
      if (!famGroup) {
        famGroup = { family: item.family, count: 0, subfamilies: {}, items: [] };
        familyMap.set(item.family, famGroup);
      }
      famGroup.count += 1;
      famGroup.subfamilies[item.subfamily] = (famGroup.subfamilies[item.subfamily] || 0) + 1;
      if (famGroup.items.length < 10) {
        famGroup.items.push(item);
      }
    }

    const families = Array.from(familyMap.values()).sort((a, b) => b.count - a.count);

    return {
      total: scored.length,
      query: cleanQuery,
      expanded_terms: expandedTokens,
      facets,
      families,
      items: scored.slice(0, limit),
    };
  }
}
