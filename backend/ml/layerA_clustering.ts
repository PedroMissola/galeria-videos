import type { PreprocessedVideo } from './preprocess.js';

export type SparseVector = Map<string, number>;

export interface FamilyClusterModel {
  idf: Record<string, number>;
  familyCentroids: Array<{
    family: string;
    vector: Record<string, number>;
    subfamilies: Array<{
      subfamily: string;
      vector: Record<string, number>;
    }>;
  }>;
}

export interface FamilyAssignment {
  family: string;
  subfamily: string;
  similarity: number;
}

export function extractTfIdfTerms(stem: string): string[] {
  const words = stem
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9%]/g, ''))
    .filter((w) => w.length > 0);

  const terms: string[] = [];

  for (let i = 0; i < words.length; i += 1) {
    terms.push(`w:${words[i]}`);
    if (i + 1 < words.length) {
      terms.push(`w2:${words[i]}_${words[i + 1]}`);
    }
    const padded = `^${words[i]}$`;
    for (let n = 3; n <= 4; n += 1) {
      if (padded.length >= n) {
        for (let j = 0; j <= padded.length - n; j += 1) {
          terms.push(`c${n}:${padded.slice(j, j + n)}`);
        }
      }
    }
  }

  return terms;
}

function buildTfIdfVectors(stems: string[]): {
  idf: Map<string, number>;
  vectors: SparseVector[];
} {
  const docFreq = new Map<string, number>();
  const termCountsPerDoc: Map<string, number>[] = [];

  for (const stem of stems) {
    const terms = extractTfIdfTerms(stem);
    const tf = new Map<string, number>();
    for (const t of terms) {
      tf.set(t, (tf.get(t) || 0) + 1);
    }
    for (const t of tf.keys()) {
      docFreq.set(t, (docFreq.get(t) || 0) + 1);
    }
    termCountsPerDoc.push(tf);
  }

  const N = stems.length;
  const idf = new Map<string, number>();
  for (const [term, df] of docFreq.entries()) {
    const base = Math.log((N + 1) / (df + 1)) + 1;
    const boost = term.startsWith('w:') ? 1.5 : term.startsWith('w2:') ? 1.35 : 0.75;
    idf.set(term, base * boost);
  }

  const vectors: SparseVector[] = termCountsPerDoc.map((tf) => {
    const vec: SparseVector = new Map();
    let normSq = 0;
    for (const [term, count] of tf.entries()) {
      const weight = (1 + Math.log(count)) * (idf.get(term) || 1);
      vec.set(term, weight);
      normSq += weight * weight;
    }
    const norm = Math.sqrt(normSq) || 1;
    for (const [term, w] of vec.entries()) {
      vec.set(term, w / norm);
    }
    return vec;
  });

  return { idf, vectors };
}

export function vectorizeWithIdf(stem: string, idf: Record<string, number>): SparseVector {
  const terms = extractTfIdfTerms(stem);
  const tf = new Map<string, number>();
  for (const t of terms) {
    tf.set(t, (tf.get(t) || 0) + 1);
  }
  const vec: SparseVector = new Map();
  let normSq = 0;
  for (const [term, count] of tf.entries()) {
    const idfVal = idf[term];
    if (!idfVal) continue;
    const weight = (1 + Math.log(count)) * idfVal;
    vec.set(term, weight);
    normSq += weight * weight;
  }
  const norm = Math.sqrt(normSq) || 1;
  for (const [term, w] of vec.entries()) {
    vec.set(term, w / norm);
  }
  return vec;
}

export function cosineSim(a: SparseVector, b: SparseVector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [k, v] of small.entries()) {
    const other = large.get(k);
    if (other !== undefined) dot += v * other;
  }
  return dot;
}

function averageCentroid(vecs: SparseVector[]): SparseVector {
  const sum: SparseVector = new Map();
  for (const v of vecs) {
    for (const [k, w] of v.entries()) {
      sum.set(k, (sum.get(k) || 0) + w);
    }
  }
  let normSq = 0;
  for (const w of sum.values()) normSq += w * w;
  const norm = Math.sqrt(normSq) || 1;
  for (const [k, w] of sum.entries()) {
    sum.set(k, w / norm);
  }
  return sum;
}

function sparseToRecord(vec: SparseVector, maxTerms = 40): Record<string, number> {
  const sorted = Array.from(vec.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxTerms);
  const out: Record<string, number> = {};
  for (const [k, v] of sorted) out[k] = Number(v.toFixed(4));
  return out;
}

function agglomerativeCluster(
  indices: number[],
  simMatrix: Float32Array,
  totalN: number,
  distanceThreshold: number,
): number[][] {
  const m = indices.length;
  if (m === 0) return [];
  if (m === 1) return [[indices[0]]];

  const clusters: number[][] = indices.map((idx) => [idx]);
  const active = new Uint8Array(m).fill(1);
  const sizes = new Int32Array(m).fill(1);
  const clusterSim = new Float32Array(m * m);

  for (let i = 0; i < m; i += 1) {
    const srcRow = indices[i] * totalN;
    const dstRow = i * m;
    for (let j = i + 1; j < m; j += 1) {
      const s = simMatrix[srcRow + indices[j]];
      clusterSim[dstRow + j] = s;
      clusterSim[j * m + i] = s;
    }
  }

  const bestNeighbor = new Int32Array(m).fill(-1);
  const bestNeighborSim = new Float32Array(m).fill(-1);

  const recomputeBest = (i: number) => {
    let bestJ = -1;
    let bestS = -1;
    const rowOff = i * m;
    for (let j = 0; j < m; j += 1) {
      if (j === i || !active[j]) continue;
      const s = clusterSim[rowOff + j];
      if (s > bestS) {
        bestS = s;
        bestJ = j;
      }
    }
    bestNeighbor[i] = bestJ;
    bestNeighborSim[i] = bestS;
  };

  for (let i = 0; i < m; i += 1) {
    recomputeBest(i);
  }

  const minSim = 1 - distanceThreshold;

  while (true) {
    let bestI = -1;
    let bestSim = -1;

    for (let i = 0; i < m; i += 1) {
      if (!active[i]) continue;
      if (bestNeighborSim[i] > bestSim) {
        bestSim = bestNeighborSim[i];
        bestI = i;
      }
    }

    if (bestI === -1 || bestSim < minSim) break;
    const bestJ = bestNeighbor[bestI];
    if (bestJ === -1 || !active[bestJ]) break;

    const sI = sizes[bestI];
    const sJ = sizes[bestJ];
    const sNew = sI + sJ;

    const rowI = bestI * m;
    const rowJ = bestJ * m;
    for (let k = 0; k < m; k += 1) {
      if (!active[k] || k === bestI || k === bestJ) continue;
      const avg = (sI * clusterSim[rowI + k] + sJ * clusterSim[rowJ + k]) / sNew;
      clusterSim[rowI + k] = avg;
      clusterSim[k * m + bestI] = avg;
    }

    clusters[bestI] = clusters[bestI].concat(clusters[bestJ]);
    sizes[bestI] = sNew;
    active[bestJ] = 0;

    recomputeBest(bestI);

    for (let k = 0; k < m; k += 1) {
      if (!active[k] || k === bestI) continue;
      if (bestNeighbor[k] === bestI || bestNeighbor[k] === bestJ) {
        recomputeBest(k);
      } else {
        const s = clusterSim[k * m + bestI];
        if (s > bestNeighborSim[k]) {
          bestNeighbor[k] = bestI;
          bestNeighborSim[k] = s;
        }
      }
    }
  }

  const result: number[][] = [];
  for (let i = 0; i < clusters.length; i += 1) {
    if (active[i]) result.push(clusters[i]);
  }
  return result;
}

function titleCaseToken(tok: string): string {
  if (!tok) return '';
  if (tok.toLowerCase() === '5min' || tok.toLowerCase() === '3min' || tok.toLowerCase() === '10min') {
    return tok.toUpperCase();
  }
  return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
}

function nameFamilyFromStems(stems: string[]): string {
  if (stems.length === 0) return 'Outros';
  if (stems.length === 1) {
    return stems[0]
      .split(/\s+/)
      .slice(0, 4)
      .map(titleCaseToken)
      .join('-');
  }

  const freq = new Map<string, number>();
  const firstPos = new Map<string, number>();

  for (const stem of stems) {
    const toks = Array.from(new Set(stem.split(/\s+/).filter(Boolean)));
    toks.forEach((tok, idx) => {
      freq.set(tok, (freq.get(tok) || 0) + 1);
      if (!firstPos.has(tok) || idx < firstPos.get(tok)!) {
        firstPos.set(tok, idx);
      }
    });
  }

  const threshold = Math.max(2, Math.ceil(stems.length * 0.5));
  let shared = Array.from(freq.entries())
    .filter(([, c]) => c >= threshold)
    .sort((a, b) => (firstPos.get(a[0]) ?? 99) - (firstPos.get(b[0]) ?? 99) || b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);

  if (shared.length === 0) {
    shared = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1] || (firstPos.get(a[0]) ?? 99) - (firstPos.get(b[0]) ?? 99))
      .slice(0, 3)
      .map(([t]) => t);
  }

  return shared.map(titleCaseToken).join('-');
}

function nameSubfamilyFromStems(stems: string[], familyName: string): string {
  const familyTokens = new Set(
    familyName
      .toLowerCase()
      .split('-')
      .filter(Boolean),
  );

  const freq = new Map<string, number>();
  const firstPos = new Map<string, number>();

  for (const stem of stems) {
    const toks = stem
      .split(/\s+/)
      .filter((t) => t && !familyTokens.has(t.toLowerCase()));
    const unique = Array.from(new Set(toks));
    unique.forEach((tok, idx) => {
      freq.set(tok, (freq.get(tok) || 0) + 1);
      if (!firstPos.has(tok) || idx < firstPos.get(tok)!) {
        firstPos.set(tok, idx);
      }
    });
  }

  if (freq.size === 0) return 'Principal';

  const threshold = Math.max(1, Math.ceil(stems.length * 0.45));
  const distinguishing = Array.from(freq.entries())
    .filter(([, c]) => c >= threshold)
    .sort((a, b) => (firstPos.get(a[0]) ?? 99) - (firstPos.get(b[0]) ?? 99) || b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);

  if (distinguishing.length === 0) return 'Principal';
  return distinguishing.map(titleCaseToken).join('-');
}

export function fitHierarchicalFamilies(videos: PreprocessedVideo[]): {
  assignments: Map<string, FamilyAssignment>;
  assignmentsByIndex: FamilyAssignment[];
  model: FamilyClusterModel;
} {
  const uniqueStems = Array.from(new Set(videos.map((v) => v.theme_stem || 'outros')));
  const N = uniqueStems.length;
  const { idf, vectors } = buildTfIdfVectors(uniqueStems);

  const simMatrix = new Float32Array(N * N);
  for (let i = 0; i < N; i += 1) {
    simMatrix[i * N + i] = 1.0;
    for (let j = i + 1; j < N; j += 1) {
      const sim = cosineSim(vectors[i], vectors[j]);
      simMatrix[i * N + j] = sim;
      simMatrix[j * N + i] = sim;
    }
  }

  const allIndices = Array.from({ length: N }, (_, i) => i);
  const familyClusters = agglomerativeCluster(allIndices, simMatrix, N, 0.58);

  const stemToAssignment = new Map<string, FamilyAssignment>();
  const usedFamilyNames = new Map<string, number>();
  const familyCentroids: FamilyClusterModel['familyCentroids'] = [];

  for (const famIdxList of familyClusters) {
    const famStems = famIdxList.map((i) => uniqueStems[i]);
    let familyName = nameFamilyFromStems(famStems);

    const dupCount = usedFamilyNames.get(familyName) || 0;
    usedFamilyNames.set(familyName, dupCount + 1);
    if (dupCount > 0) {
      familyName = `${familyName}-${dupCount + 1}`;
    }

    const famCentroid = averageCentroid(famIdxList.map((i) => vectors[i]));

    const subClusters =
      famIdxList.length > 1
        ? agglomerativeCluster(famIdxList, simMatrix, N, 0.26)
        : [famIdxList];

    const subEntries: Array<{ subfamily: string; vector: Record<string, number> }> = [];
    const usedSubNames = new Map<string, number>();

    for (const subIdxList of subClusters) {
      const subStems = subIdxList.map((i) => uniqueStems[i]);
      let subName =
        subClusters.length === 1 ? 'Principal' : nameSubfamilyFromStems(subStems, familyName);

      const subDup = usedSubNames.get(subName) || 0;
      usedSubNames.set(subName, subDup + 1);
      if (subDup > 0) subName = `${subName}-${subDup + 1}`;

      const subCentroid = averageCentroid(subIdxList.map((i) => vectors[i]));
      subEntries.push({
        subfamily: subName,
        vector: sparseToRecord(subCentroid, 25),
      });

      for (const idx of subIdxList) {
        const sim = cosineSim(vectors[idx], subCentroid);
        stemToAssignment.set(uniqueStems[idx], {
          family: familyName,
          subfamily: subName,
          similarity: Number(sim.toFixed(3)),
        });
      }
    }

    familyCentroids.push({
      family: familyName,
      vector: sparseToRecord(famCentroid, 35),
      subfamilies: subEntries,
    });
  }

  const assignments = new Map<string, FamilyAssignment>();
  const assignmentsByIndex: FamilyAssignment[] = new Array(videos.length);
  for (let i = 0; i < videos.length; i += 1) {
    const v = videos[i];
    const a = stemToAssignment.get(v.theme_stem || 'outros') ?? {
      family: 'Outros',
      subfamily: 'Principal',
      similarity: 0,
    };
    assignments.set(v.raw_name, a);
    assignmentsByIndex[i] = a;
  }

  const idfRecord: Record<string, number> = {};
  for (const [k, val] of idf.entries()) {
    idfRecord[k] = Number(val.toFixed(4));
  }

  return {
    assignments,
    assignmentsByIndex,
    model: {
      idf: idfRecord,
      familyCentroids,
    },
  };
}

export function predictFamilyFromModel(
  themeStem: string,
  model: FamilyClusterModel,
): FamilyAssignment {
  const vec = vectorizeWithIdf(themeStem, model.idf);
  let bestFamily = 'Outros';
  let bestFamSim = -1;
  let bestFamEntry: FamilyClusterModel['familyCentroids'][number] | null = null;

  for (const fam of model.familyCentroids) {
    const famVec = new Map(Object.entries(fam.vector));
    const sim = cosineSim(vec, famVec);
    if (sim > bestFamSim) {
      bestFamSim = sim;
      bestFamily = fam.family;
      bestFamEntry = fam;
    }
  }

  if (!bestFamEntry || bestFamSim < 0.25) {
    return {
      family: 'Outros',
      subfamily: 'Principal',
      similarity: Math.max(0, Number(bestFamSim.toFixed(3))),
    };
  }

  let bestSub = 'Principal';
  let bestSubSim = -1;
  for (const sub of bestFamEntry.subfamilies) {
    const subVec = new Map(Object.entries(sub.vector));
    const sim = cosineSim(vec, subVec);
    if (sim > bestSubSim) {
      bestSubSim = sim;
      bestSub = sub.subfamily;
    }
  }

  return {
    family: bestFamily,
    subfamily: bestSub,
    similarity: Number(Math.max(bestFamSim, bestSubSim).toFixed(3)),
  };
}
