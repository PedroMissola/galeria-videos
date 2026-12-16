import { extractTfIdfTerms } from './layerA_clustering.js';
import { stripDiacritics, type PreprocessedVideo } from './preprocess.js';

export type FunctionalCategory =
  | 'Contadores (Countdowns)'
  | 'Assets / Telas de Culto e Abertura'
  | 'Backgrounds / Loops Visuais'
  | 'Transições';

export type VideoLanguage = 'PT-BR' | 'EN / Universal';

export interface SgdModelState {
  classes: string[];
  weights: Record<string, Record<string, number>>;
  bias: Record<string, number>;
  stepCount: number;
  learningRate: number;
  l2: number;
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n];
}

export function fuzzyRatio(a: string, b: string): number {
  const la = stripDiacritics(a).toLowerCase();
  const lb = stripDiacritics(b).toLowerCase();
  const maxLen = Math.max(la.length, lb.length);
  if (maxLen === 0) return 100;
  return Math.round(((maxLen - levenshteinDistance(la, lb)) / maxLen) * 100);
}

export function fuzzyHasAny(tokens: string[], targets: string[], minRatio = 82): boolean {
  for (const tok of tokens) {
    if (tok.length < 4) {
      if (targets.includes(tok)) return true;
      continue;
    }
    for (const tgt of targets) {
      if (tok === tgt) return true;
      if (Math.abs(tok.length - tgt.length) <= 2 && fuzzyRatio(tok, tgt) >= minRatio) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Lightweight Online Linear / Logistic Regression Classifier (One-vs-Rest SGD with L2).
 * Supports incremental `partial_fit()` for human-in-the-loop feedback.
 */
export class OnlineSGDClassifier {
  classes: string[];
  weights: Record<string, Record<string, number>>;
  bias: Record<string, number>;
  stepCount: number;
  learningRate: number;
  l2: number;

  constructor(classes: string[], learningRate = 0.25, l2 = 1e-4) {
    this.classes = [...classes];
    this.weights = {};
    this.bias = {};
    this.stepCount = 0;
    this.learningRate = learningRate;
    this.l2 = l2;
    for (const c of this.classes) {
      this.weights[c] = {};
      this.bias[c] = 0;
    }
  }

  private featurize(text: string): Map<string, number> {
    const terms = extractTfIdfTerms(stripDiacritics(text).toLowerCase());
    const vec = new Map<string, number>();
    let normSq = 0;
    for (const t of terms) {
      const val = (vec.get(t) || 0) + 1;
      vec.set(t, val);
    }
    for (const v of vec.values()) normSq += v * v;
    const norm = Math.sqrt(normSq) || 1;
    for (const [k, v] of vec.entries()) vec.set(k, v / norm);
    return vec;
  }

  private sigmoid(z: number): number {
    if (z >= 20) return 1;
    if (z <= -20) return 0;
    return 1 / (1 + Math.exp(-z));
  }

  private scoreClass(cls: string, feats: Map<string, number>): number {
    const w = this.weights[cls];
    let z = this.bias[cls] || 0;
    if (w) {
      for (const [k, val] of feats.entries()) {
        const wk = w[k];
        if (wk) z += wk * val;
      }
    }
    return z;
  }

  partialFit(samples: Array<{ text: string; label: string }>, epochs = 1): void {
    for (let ep = 0; ep < epochs; ep += 1) {
      for (const sample of samples) {
        if (!this.weights[sample.label]) {
          this.classes.push(sample.label);
          this.weights[sample.label] = {};
          this.bias[sample.label] = 0;
        }
        const feats = this.featurize(sample.text);
        this.stepCount += 1;
        const lr = this.learningRate / (1 + 0.0005 * this.stepCount);

        for (const cls of this.classes) {
          const y = cls === sample.label ? 1 : 0;
          const p = this.sigmoid(this.scoreClass(cls, feats));
          const err = p - y;
          this.bias[cls] -= lr * err;
          const w = this.weights[cls];
          for (const [k, xk] of feats.entries()) {
            const prev = w[k] || 0;
            const next = prev - lr * (err * xk + this.l2 * prev);
            if (Math.abs(next) > 1e-6) {
              w[k] = next;
            } else {
              delete w[k];
            }
          }
        }
      }
    }
  }

  fit(samples: Array<{ text: string; label: string }>, epochs = 5): void {
    this.partialFit(samples, epochs);
  }

  predict(text: string): { label: string; confidence: number } {
    const feats = this.featurize(text);
    const scores = this.classes.map((cls) => ({
      cls,
      prob: this.sigmoid(this.scoreClass(cls, feats)),
    }));
    scores.sort((a, b) => b.prob - a.prob);
    const sum = scores.reduce((acc, s) => acc + s.prob, 0) || 1;
    const top = scores[0];
    return {
      label: top.cls,
      confidence: Number((top.prob / sum).toFixed(3)),
    };
  }

  toJSON(): SgdModelState {
    // Prune tiny weights to keep serialized model compact
    const compactWeights: Record<string, Record<string, number>> = {};
    for (const cls of this.classes) {
      const entries = Object.entries(this.weights[cls] || {}).filter(([, v]) => Math.abs(v) >= 0.01);
      compactWeights[cls] = Object.fromEntries(
        entries.map(([k, v]) => [k, Number(v.toFixed(4))]),
      );
    }
    return {
      classes: this.classes,
      weights: compactWeights,
      bias: Object.fromEntries(
        Object.entries(this.bias).map(([k, v]) => [k, Number(v.toFixed(4))]),
      ),
      stepCount: this.stepCount,
      learningRate: this.learningRate,
      l2: this.l2,
    };
  }

  static fromJSON(state: SgdModelState): OnlineSGDClassifier {
    const clf = new OnlineSGDClassifier(state.classes, state.learningRate, state.l2);
    clf.weights = state.weights;
    clf.bias = state.bias;
    clf.stepCount = state.stepCount;
    return clf;
  }
}

const COMPOUND_COLORS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bnavy[\s_-]?blue\b/i, label: 'Navy-Blue' },
  { pattern: /\bsky[\s_-]?blue\b/i, label: 'Sky-Blue' },
  { pattern: /\bslate[\s_-]?gray[\s_-]?blue\b/i, label: 'Slate-Gray-Blue' },
  { pattern: /\bred[\s_-]?hot\b/i, label: 'Red-Hot' },
  { pattern: /\byellow[\s_-]?gold\b/i, label: 'Yellow-Gold' },
  { pattern: /\bblack[\s_-]?and[\s_-]?white\b/i, label: 'Black-And-White' },
  { pattern: /\bgreenish\b/i, label: 'Greenish' },
  { pattern: /\bbluish\b/i, label: 'Bluish' },
  { pattern: /\breddish\b/i, label: 'Reddish' },
  { pattern: /\b(terra|tera)\b/i, label: 'Terra' },
  { pattern: /\bmoss\b/i, label: 'Moss' },
  { pattern: /\bsand\b/i, label: 'Sand' },
  { pattern: /\btaupe\b/i, label: 'Taupe' },
  { pattern: /\b(amber|ambar)\b/i, label: 'Amber' },
  { pattern: /\b(beige|bege)\b/i, label: 'Beige' },
];

const SIMPLE_COLORS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(blue|azul)\b/i, label: 'Blue' },
  { pattern: /\b(green|verde)\b/i, label: 'Green' },
  { pattern: /\b(red|vermelho)\b/i, label: 'Red' },
  { pattern: /\b(yellow|amarelo)\b/i, label: 'Yellow' },
  { pattern: /\b(purple|violet|roxo)\b/i, label: 'Purple' },
  { pattern: /\b(orange|laranja)\b/i, label: 'Orange' },
  { pattern: /\b(black|preto)\b/i, label: 'Black' },
  { pattern: /\b(white|branco)\b/i, label: 'White' },
  { pattern: /\b(gray|grey|cinza)\b/i, label: 'Gray' },
  { pattern: /\b(brown|marrom)\b/i, label: 'Brown' },
  { pattern: /\b(pink|rosa)\b/i, label: 'Pink' },
  { pattern: /\b(teal|cyan)\b/i, label: 'Teal' },
  { pattern: /\b(golden|gold|dourado)\b/i, label: 'Gold' },
  { pattern: /\bcolored\b/i, label: 'Multicolor' },
];

const MODIFIERS_LIST: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /50%/i, label: '50%' },
  { pattern: /\bfilled\b/i, label: 'Filled' },
  { pattern: /\bborder\b/i, label: 'Border' },
  { pattern: /\barc(hes)?\b/i, label: 'Arc' },
  { pattern: /\blines?\b/i, label: 'Lines' },
  { pattern: /\bsegments?\b/i, label: 'Segments' },
  { pattern: /\bblur\b/i, label: 'Blur' },
  { pattern: /\bneon\b/i, label: 'Neon' },
  { pattern: /\bglass\b/i, label: 'Glass' },
  { pattern: /\bdark\b/i, label: 'Dark' },
  { pattern: /\blight\b/i, label: 'Light' },
  { pattern: /\bhorizontal\b/i, label: 'Horizontal' },
  { pattern: /\bvertical\b/i, label: 'Vertical' },
];

export function extractColorsAndModifiers(cleanName: string): {
  colors: string[];
  modifiers: string[];
} {
  const colors = new Set<string>();
  let residual = cleanName;

  for (const c of COMPOUND_COLORS) {
    if (c.pattern.test(residual)) {
      colors.add(c.label);
      residual = residual.replace(c.pattern, ' ');
    }
  }

  for (const c of SIMPLE_COLORS) {
    if (c.pattern.test(residual)) {
      colors.add(c.label);
    }
  }

  const modifiers = new Set<string>();
  for (const m of MODIFIERS_LIST) {
    if (m.pattern.test(cleanName)) {
      modifiers.add(m.label);
    }
  }

  return {
    colors: Array.from(colors),
    modifiers: Array.from(modifiers),
  };
}

export function detectLanguage(rawName: string, cleanName: string): VideoLanguage {
  const combined = stripDiacritics(`${rawName} ${cleanName}`).toLowerCase();
  const tokens = combined.split(/[\s._-]+/).filter(Boolean);

  if (
    tokens.includes('prt') ||
    fuzzyHasAny(
      tokens,
      [
        'bem', 'vindo', 'santa', 'ceia', 'pascoa', 'contador', 'meu', 'corpo',
        'sangue', 'ele', 'vive', 'versiculo', 'titulo', 'pao', 'vinho',
        'vermelho', 'terra', 'tera', 'natal', 'transicao',
      ],
      85,
    )
  ) {
    return 'PT-BR';
  }
  return 'EN / Universal';
}

export function bootstrapFunctionalCategory(rawName: string, cleanName: string): FunctionalCategory {
  const combined = stripDiacritics(`${rawName} ${cleanName}`).toLowerCase();
  const tokens = combined.split(/[\s._-]+/).filter(Boolean);

  if (fuzzyHasAny(tokens, ['transition', 'transicao', 'transicoes', 'stinger', 'wipe'], 82)) {
    return 'Transições';
  }

  if (
    fuzzyHasAny(tokens, ['countdown', 'coutdown', 'contador', 'timer', '5min', '3min', '10min'], 80) ||
    /\b\d+\s*min\b/i.test(combined)
  ) {
    return 'Contadores (Countdowns)';
  }

  if (
    fuzzyHasAny(
      tokens,
      [
        'vindo', 'ceia', 'pascoa', 'easter', 'jesus', 'king', 'kings', 'crown',
        'thorns', 'welcome', 'titulo', 'intro', 'versiculo', 'corpo', 'sangue',
        'ele', 'vive', 'pao', 'vinho', 'christmas', 'natal', 'cross', 'cruz',
      ],
      84,
    )
  ) {
    return 'Assets / Telas de Culto e Abertura';
  }

  return 'Backgrounds / Loops Visuais';
}

export const FUNCTIONAL_CATEGORIES: FunctionalCategory[] = [
  'Contadores (Countdowns)',
  'Assets / Telas de Culto e Abertura',
  'Backgrounds / Loops Visuais',
  'Transições',
];

export function trainLayerBClassifier(videos: PreprocessedVideo[]): OnlineSGDClassifier {
  const classifier = new OnlineSGDClassifier(FUNCTIONAL_CATEGORIES, 0.3, 1e-4);

  // Deduplicate training examples by clean_name for balanced epoch fitting
  const seen = new Set<string>();
  const samples: Array<{ text: string; label: FunctionalCategory }> = [];
  for (const v of videos) {
    const key = v.clean_name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    samples.push({
      text: `${v.clean_name} ${v.theme_stem}`,
      label: bootstrapFunctionalCategory(v.raw_name, v.clean_name),
    });
  }

  classifier.fit(samples, 6);
  return classifier;
}
