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
   1. REGEX & STOPWORDS FOR TECHNICAL METADATA STRIPPING
   ========================================================================= */

// Technical tags related to size, quality, resolution, codecs and framerates
const TECH_TAGS_REGEX =
  /\b(4k|8k|2k|uhd|fhd|qhd|hd|1080p|720p|2160p|1440p|480p|360p|ultrawide|ultra-wide|wide|21:9|21-9|32:9|32-9|vertical|9:16|9-16|16:9|16-9|60fps|30fps|120fps|24fps|60_fps|30_fps|hdr|sdr|x264|x265|hevc|h264|h265|60hz|144hz|\d{3,4}[xX*]\d{3,4})\b/gi;

// Extension regex
const EXTENSION_REGEX = /\.(mp4|mkv|mov|webm|avi|wmv|flv|m4v)$/i;

// Sequence numbers and common file prefixes/suffixes to ignore
const SEQUENCE_REGEX = /\b(v\d+|\d+v|pt\d+|\d+fps|no\d+|part\d+|\d{1,4}|c[oó]pia|\d+k)\b/gi;

// Stopwords in Portuguese, English, and common video metadata words
const STOPWORDS = new Set([
  'video', 'videos', 'vídeo', 'vídeos', 'fundo', 'fundos', 'background', 'backgrounds',
  'wallpaper', 'wallpapers', 'loop', 'loops', 'animation', 'animado', 'motion', 'screen',
  'the', 'and', 'for', 'with', 'from', 'into', 'over', 'free', 'pack', 'part', 'vol',
  'para', 'com', 'sem', 'por', 'sobre', 'novo', 'nova', 'tela', 'efeito', 'efeitos',
  'download', 'full', 'version', 'final', 'render', 'edit', 'edition', 'sample', 'test',
  'clip', 'clips', 'live', 'asset', 'assets', 'intro', 'outro', 'original', 'preview',
  'master', 'cut', 'high', 'low', 'best', 'pro', 'raw', 'stock', 'footage', 'free',
  'uma', 'uns', 'umas', 'esse', 'essa', 'este', 'esta', 'isto', 'isso', 'aqui', 'ali',
  'das', 'dos', 'del', 'las', 'los', 'que', 'qual', 'como', 'mais', 'menos', 'muito'
]);

/**
 * Cleans a video title by removing technical quality, resolution, format, and dimension tags.
 */
export function cleanVideoTitle(fileName: string): string {
  let cleaned = fileName.replace(EXTENSION_REGEX, '');
  cleaned = cleaned.replace(TECH_TAGS_REGEX, ' ');
  cleaned = cleaned.replace(SEQUENCE_REGEX, ' ');
  // Replace symbols/brackets with spaces
  cleaned = cleaned.replace(/[\[\]\(\)\{\}\-_\.\+\=\|\/\\]+/g, ' ');
  // Collapse whitespace
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned;
}

/* =========================================================================
   2. MACHINE LEARNING: NLP TOKENIZATION, STEMMING & N-GRAMS
   ========================================================================= */

/**
 * Normalizes a word by applying light morphological stemming heuristics for PT/EN.
 * Maps plurals and variations to their root (e.g. "partículas" -> "particula", "waves" -> "wave").
 */
function stemWord(word: string): string {
  let w = word.toLowerCase().trim();
  if (w.length <= 3) return w;

  // Remove accents
  const normalized = w.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // Suffix pruning
  if (normalized.endsWith('oes') || normalized.endsWith('ões')) {
    return normalized.slice(0, -3) + 'ao';
  }
  if (normalized.endsWith('mentos') || normalized.endsWith('mento')) {
    return normalized.slice(0, -5);
  }
  if (normalized.endsWith('ing') && normalized.length > 5) {
    return normalized.slice(0, -3);
  }
  if (normalized.endsWith('ores') || normalized.endsWith('eres')) {
    return normalized.slice(0, -2);
  }
  if (normalized.endsWith('ns') && normalized.length > 3) {
    return normalized.slice(0, -2) + 'm';
  }
  if (normalized.endsWith('is') && normalized.length > 4) {
    return normalized.slice(0, -2) + 'l';
  }
  if (normalized.endsWith('es') && normalized.length > 4) {
    return normalized.slice(0, -2);
  }
  if (normalized.endsWith('s') && !normalized.endsWith('ss') && normalized.length > 3) {
    return normalized.slice(0, -1);
  }

  return normalized;
}

/**
 * Extracts sanitized tokens, stems, and multi-word n-grams (unigrams + bigrams).
 */
function extractNgrams(cleanedTitle: string): { tokens: string[]; stems: string[]; ngrams: string[] } {
  const rawWords = cleanedTitle
    .toLowerCase()
    .split(/[^a-záàâãéèêíïóôõöúçñ0-9]+/i)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOPWORDS.has(w));

  const tokens = rawWords;
  const stems = rawWords.map((w) => stemWord(w));
  const ngrams: string[] = [...rawWords];

  // Generate bigrams (e.g. "cyberpunk city", "luz divina", "ondas sonoras")
  for (let i = 0; i < rawWords.length - 1; i++) {
    const bigram = `${rawWords[i]} ${rawWords[i + 1]}`;
    ngrams.push(bigram);
  }

  return { tokens, stems, ngrams };
}

/* =========================================================================
   3. TF-IDF VECTOR SPACE MODEL & COSINE SIMILARITY
   ========================================================================= */

interface DocumentVector {
  video: DriveVideo;
  cleanedTitle: string;
  tokens: string[];
  ngrams: string[];
  tfidf: Map<string, number>;
  norm: number;
}

/**
 * Computes the TF-IDF representation for each video.
 */
function buildTfidfCorpus(videos: DriveVideo[]): {
  docs: DocumentVector[];
  vocab: Map<string, number>;
  idf: Map<string, number>;
} {
  const docs: DocumentVector[] = [];
  const docFreq = new Map<string, number>();

  // 1. Tokenize each document
  for (const video of videos) {
    const cleaned = cleanVideoTitle(video.name);
    const { tokens, ngrams } = extractNgrams(cleaned);

    const doc: DocumentVector = {
      video,
      cleanedTitle: cleaned,
      tokens,
      ngrams,
      tfidf: new Map(),
      norm: 0,
    };

    const uniqueNgrams = new Set(ngrams);
    for (const term of uniqueNgrams) {
      docFreq.set(term, (docFreq.get(term) || 0) + 1);
    }

    docs.push(doc);
  }

  // 2. Compute smooth IDF: ln(1 + N / (1 + DF)) + 1
  const N = videos.length;
  const idf = new Map<string, number>();
  for (const [term, df] of docFreq.entries()) {
    idf.set(term, Math.log((1 + N) / (1 + df)) + 1);
  }

  // 3. Compute TF-IDF weights and L2 unit vector norms
  for (const doc of docs) {
    const termCount = new Map<string, number>();
    for (const term of doc.ngrams) {
      termCount.set(term, (termCount.get(term) || 0) + 1);
    }

    let sumSquares = 0;
    const totalTerms = doc.ngrams.length || 1;

    for (const [term, count] of termCount.entries()) {
      const tf = count / totalTerms;
      const termIdf = idf.get(term) || 1;
      // Bigrams receive a slight semantic bonus (1.25x) because multi-words carry more contextual meaning
      const bigramBonus = term.includes(' ') ? 1.25 : 1.0;
      const weight = tf * termIdf * bigramBonus;

      doc.tfidf.set(term, weight);
      sumSquares += weight * weight;
    }

    doc.norm = Math.sqrt(sumSquares) || 1;
  }

  return { docs, vocab: docFreq, idf };
}

/**
 * Computes Cosine Similarity between two TF-IDF document vectors:
 * cos(u, v) = (u . v) / (||u|| * ||v||)
 */
function computeCosineSimilarity(docA: DocumentVector, docB: DocumentVector): number {
  if (docA.norm === 0 || docB.norm === 0) return 0;

  // Dot product over shared terms
  let dotProduct = 0;
  const [smaller, larger] =
    docA.tfidf.size < docB.tfidf.size ? [docA.tfidf, docB.tfidf] : [docB.tfidf, docA.tfidf];

  for (const [term, weightA] of smaller.entries()) {
    const weightB = larger.get(term);
    if (weightB) {
      dotProduct += weightA * weightB;
    }
  }

  return dotProduct / (docA.norm * docB.norm);
}

/* =========================================================================
   4. MACHINE LEARNING CLUSTERING: DENSITY MEDOID AGGLOMERATIVE ENGINE
   ========================================================================= */

/**
 * Extracts and computes the most frequent, statistically meaningful keywords/tags across all videos
 * using Global Information Gain (Term Frequency * Inverse Document Frequency * Coverage).
 */
export function extractTopVideoTags(videos: DriveVideo[], maxTags = 16): VideoTag[] {
  if (videos.length === 0) return [];

  const { docs, vocab, idf } = buildTfidfCorpus(videos);
  const scoreMap = new Map<string, { term: string; count: number; score: number }>();

  // Aggregate TF-IDF scores across all docs
  for (const doc of docs) {
    for (const [term, weight] of doc.tfidf.entries()) {
      const df = vocab.get(term) || 0;
      if (df < (videos.length > 6 ? 2 : 1)) continue; // Filter isolated one-offs

      const current = scoreMap.get(term) || {
        term,
        count: df,
        score: 0,
      };

      current.score += weight * (idf.get(term) || 1);
      scoreMap.set(term, current);
    }
  }

  const sorted = Array.from(scoreMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, maxTags);

  return sorted.map((item) => {
    // Format nicely: capitalize words
    const formatted = item.term
      .split(' ')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    return {
      tag: formatted,
      count: item.count,
    };
  });
}

/**
 * Groups videos using ML Density-based Clustering & Cosine Similarity.
 * Automatically discovers semantic themes and clusters with representative centroids.
 */
export function groupVideosByCleanTheme(videos: DriveVideo[], maxGroups = 12): VideoGroup[] {
  if (videos.length === 0) return [];

  if (videos.length <= 2) {
    const totalSize = videos.reduce((sum, v) => sum + v.sizeBytes, 0);
    return [
      {
        id: 'all',
        name: 'Todos os Vídeos',
        count: videos.length,
        totalSizeBytes: totalSize,
        totalSizeFormatted: formatBytes(totalSize),
        videos,
      },
    ];
  }

  const { docs } = buildTfidfCorpus(videos);

  // 1. Calculate pairwise similarity and local density
  const SIMILARITY_THRESHOLD = 0.22; // Semantic affinity threshold
  const n = docs.length;
  const similarityMatrix: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  const densities: number[] = Array(n).fill(0);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = computeCosineSimilarity(docs[i], docs[j]);
      similarityMatrix[i][j] = sim;
      similarityMatrix[j][i] = sim;
      if (sim >= SIMILARITY_THRESHOLD) {
        densities[i] += sim;
        densities[j] += sim;
      }
    }
  }

  // 2. Identify Cluster Medoids (density peaks)
  const medoidIndices: number[] = [];
  const assigned = new Array(n).fill(false);

  // Sort candidate docs by density
  const candidates = docs.map((_, idx) => idx).sort((a, b) => densities[b] - densities[a]);

  for (const idx of candidates) {
    if (densities[idx] < 0.2) continue; // Noise / isolated
    if (medoidIndices.length >= maxGroups) break;

    // Check if this medoid is sufficiently distinct from existing medoids
    const isTooClose = medoidIndices.some((m) => similarityMatrix[idx][m] > 0.45);
    if (!isTooClose) {
      medoidIndices.push(idx);
    }
  }

  // Fallback: if no medoids found, extract top keywords
  if (medoidIndices.length === 0) {
    const topTags = extractTopVideoTags(videos, maxGroups);
    if (topTags.length === 0) {
      const totalSize = videos.reduce((sum, v) => sum + v.sizeBytes, 0);
      return [
        {
          id: 'all',
          name: 'Todos os Vídeos',
          count: videos.length,
          totalSizeBytes: totalSize,
          totalSizeFormatted: formatBytes(totalSize),
          videos,
        },
      ];
    }

    // Assign based on top tag substring match
    const groupsMap = new Map<string, DriveVideo[]>();
    topTags.forEach((t) => groupsMap.set(t.tag, []));
    const outros: DriveVideo[] = [];

    for (const v of videos) {
      const cl = cleanVideoTitle(v.name).toLowerCase();
      let matched = false;
      for (const t of topTags) {
        if (cl.includes(t.tag.toLowerCase())) {
          groupsMap.get(t.tag)!.push(v);
          matched = true;
          break;
        }
      }
      if (!matched) outros.push(v);
    }

    const res: VideoGroup[] = [];
    for (const t of topTags) {
      const list = groupsMap.get(t.tag) || [];
      if (list.length > 0) {
        const sz = list.reduce((acc, x) => acc + x.sizeBytes, 0);
        res.push({
          id: t.tag.toLowerCase(),
          name: t.tag,
          count: list.length,
          totalSizeBytes: sz,
          totalSizeFormatted: formatBytes(sz),
          videos: list,
        });
      }
    }
    if (outros.length > 0) {
      const sz = outros.reduce((acc, x) => acc + x.sizeBytes, 0);
      res.push({
        id: 'outros',
        name: 'Outros Temas',
        count: outros.length,
        totalSizeBytes: sz,
        totalSizeFormatted: formatBytes(sz),
        videos: outros,
      });
    }
    return res;
  }

  // 3. Assign each video to the closest cluster medoid
  const clusters: { medoidIndex: number; memberIndices: number[] }[] = medoidIndices.map((m) => ({
    medoidIndex: m,
    memberIndices: [m],
  }));
  assigned[candidates[0]] = true;
  medoidIndices.forEach((m) => (assigned[m] = true));

  const unassignedVideos: DriveVideo[] = [];

  for (let i = 0; i < n; i++) {
    if (assigned[i]) continue;

    let bestCluster = -1;
    let maxSim = 0;

    for (let c = 0; c < clusters.length; c++) {
      const medoidIdx = clusters[c].medoidIndex;
      const sim = similarityMatrix[i][medoidIdx];
      if (sim > maxSim && sim >= SIMILARITY_THRESHOLD) {
        maxSim = sim;
        bestCluster = c;
      }
    }

    if (bestCluster !== -1) {
      clusters[bestCluster].memberIndices.push(i);
      assigned[i] = true;
    } else {
      unassignedVideos.push(docs[i].video);
    }
  }

  // 4. Form Named VideoGroups by discovering the cluster's highest TF-IDF concept
  const result: VideoGroup[] = [];

  for (const cluster of clusters) {
    if (cluster.memberIndices.length === 0) continue;

    const clusterVideos = cluster.memberIndices.map((idx) => docs[idx].video);
    const clusterDocs = cluster.memberIndices.map((idx) => docs[idx]);

    // Discover the most central and distinctive term for this cluster
    const clusterTermScores = new Map<string, number>();
    for (const d of clusterDocs) {
      for (const [term, w] of d.tfidf.entries()) {
        clusterTermScores.set(term, (clusterTermScores.get(term) || 0) + w);
      }
    }

    let topTerm = '';
    let topScore = -1;
    for (const [term, score] of clusterTermScores.entries()) {
      if (score > topScore) {
        topScore = score;
        topTerm = term;
      }
    }

    if (!topTerm) {
      topTerm = cleanVideoTitle(docs[cluster.medoidIndex].video.name).slice(0, 24);
    }

    // Capitalize label nicely
    const groupName = topTerm
      .split(' ')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');

    const totalSize = clusterVideos.reduce((sum, v) => sum + v.sizeBytes, 0);

    result.push({
      id: topTerm.toLowerCase().replace(/\s+/g, '-'),
      name: groupName,
      count: clusterVideos.length,
      totalSizeBytes: totalSize,
      totalSizeFormatted: formatBytes(totalSize),
      videos: clusterVideos,
    });
  }

  // Sort groups by size (most populated themes first)
  result.sort((a, b) => b.count - a.count);

  // 5. Add "Outros Temas" for remaining unassigned videos
  if (unassignedVideos.length > 0) {
    const totalSize = unassignedVideos.reduce((sum, v) => sum + v.sizeBytes, 0);
    result.push({
      id: 'outros',
      name: 'Outros Temas',
      count: unassignedVideos.length,
      totalSizeBytes: totalSize,
      totalSizeFormatted: formatBytes(totalSize),
      videos: unassignedVideos,
    });
  }

  return result;
}

/**
 * Groups videos by Subfolder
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
      const totalSize = vids.reduce((sum, v) => sum + v.sizeBytes, 0);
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

/**
 * Groups videos by Resolution / Format
 */
export function groupVideosByResolution(videos: DriveVideo[]): VideoGroup[] {
  const map = new Map<string, DriveVideo[]>();

  const getCat = (v: DriveVideo) => {
    if (v.isUltrawide) return 'Ultrawide 21:9 / 32:9';
    if (v.is4K) return '4K UHD (2160p)';
    if (v.is1440p) return '1440p 2K (QHD)';
    if (v.is1080p) return '1080p Full HD';
    if (v.is720p) return '720p HD';
    if (v.isVertical) return 'Vertical 9:16 (Shorts / Reels)';
    return 'Resolução Padrão';
  };

  for (const video of videos) {
    const cat = getCat(video);
    if (!map.has(cat)) {
      map.set(cat, []);
    }
    map.get(cat)!.push(video);
  }

  return Array.from(map.entries())
    .map(([cat, vids]) => {
      const totalSize = vids.reduce((sum, v) => sum + v.sizeBytes, 0);
      return {
        id: cat,
        name: cat,
        count: vids.length,
        totalSizeBytes: totalSize,
        totalSizeFormatted: formatBytes(totalSize),
        videos: vids,
      };
    })
    .sort((a, b) => b.count - a.count);
}
