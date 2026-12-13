export type AspectRatioKey = '16:9' | '9:16' | '1:1' | '4:3' | '21:9' | '32:9' | '48:9';

export type ResolutionKey = '4K' | '1440P' | '1080P' | '720P' | 'SD';

export type FormatKey =
  | '1080P'
  | '4K'
  | '1440P'
  | '720P'
  | '9:16'
  | '1:1'
  | '4:3'
  | 'ULTRAWIDE'
  | 'SUPER_ULTRAWIDE'
  | 'TRIPLE_ULTRAWIDE';

export interface ClassifiedSpecs {
  width: number;
  height: number;
  aspectRatio: number;
  aspectRatioKey: AspectRatioKey;
  aspectRatioLabel: string;
  resolutionKey: ResolutionKey;
  formatKey: FormatKey;
  resolutionLabel: string;
  isUltrawide: boolean;
  is4K: boolean;
  is1440p: boolean;
  is1080p: boolean;
  is720p: boolean;
  isVertical: boolean;
  isSquare: boolean;
  is4_3: boolean;
}

export const CANONICAL_FORMAT_LABELS: Record<FormatKey, string> = {
  '1080P': '1080P Full HD (16:9)',
  '4K': '4K UHD (3840×2160)',
  '1440P': '1440P QHD (2560×1440)',
  '720P': '720P HD (1280×720)',
  '9:16': 'Vertical (9:16)',
  '1:1': 'Quadrado (1:1)',
  '4:3': 'Standard (4:3)',
  ULTRAWIDE: 'Ultrawide (21:9)',
  SUPER_ULTRAWIDE: 'Super Ultrawide (32:9)',
  TRIPLE_ULTRAWIDE: 'Triple Ultrawide (48:9)',
};

export function normalizeFormatFilter(raw?: string | null): FormatKey | 'all' {
  if (!raw) return 'all';
  const upper = raw.trim().toUpperCase();
  if (!upper || upper === 'ALL') return 'all';

  if (upper === '1080P' || upper === 'FHD') return '1080P';
  if (upper === '4K' || upper === 'UHD' || upper === '2160P') return '4K';
  if (upper === '1440P' || upper === 'QHD' || upper === '2K') return '1440P';
  if (upper === '720P' || upper === 'HD') return '720P';
  if (upper === '9:16' || upper === 'VERTICAL' || upper === '9-16' || upper === '9_16') return '9:16';
  if (upper === '1:1' || upper === 'QUADRADO' || upper === 'SQUARE' || upper === '1-1') return '1:1';
  if (upper === '4:3' || upper === '4-3' || upper === '4_3' || upper === 'STANDARD') return '4:3';
  if (upper === 'TRIPLE_ULTRAWIDE' || upper === 'TRIPLE' || upper === '48:9') return 'TRIPLE_ULTRAWIDE';
  if (upper === 'SUPER_ULTRAWIDE' || upper === 'SUPER' || upper === 'SUPERWIDE' || upper === '32:9') {
    return 'SUPER_ULTRAWIDE';
  }
  if (upper === 'ULTRAWIDE' || upper === '21:9') return 'ULTRAWIDE';

  return 'all';
}

export function classifyVideoSpecs(
  fileName: string,
  rawWidth = 0,
  rawHeight = 0,
): ClassifiedSpecs {
  const lower = fileName.toLowerCase();
  let width = Number(rawWidth) || 0;
  let height = Number(rawHeight) || 0;

  // Deduce dimensions from filename only when metadata is missing
  if (width === 0 || height === 0) {
    if (lower.includes('5760x1080') || lower.includes('triple_ultrawide') || lower.includes('triple-ultrawide')) {
      width = 5760;
      height = 1080;
    } else if (lower.includes('5120x1440')) {
      width = 5120;
      height = 1440;
    } else if (lower.includes('3840x1080') || lower.includes('super_ultrawide') || lower.includes('super-ultrawide') || lower.includes('superwide')) {
      width = 3840;
      height = 1080;
    } else if (lower.includes('3440x1440')) {
      width = 3440;
      height = 1440;
    } else if (lower.includes('2560x1080')) {
      width = 2560;
      height = 1080;
    } else if (lower.includes('1080x1920') || /\b9[-_x:]16\b/.test(lower)) {
      width = 1080;
      height = 1920;
    } else if (lower.includes('1080x1080') || /\b1[-_x:]1\b/.test(lower)) {
      width = 1080;
      height = 1080;
    } else if (lower.includes('1440x1080') || /\b4[-_x:]3\b/.test(lower)) {
      width = 1440;
      height = 1080;
    } else if (lower.includes('3840x2160') || /\b4k\b/.test(lower) || lower.includes('2160p') || lower.includes('uhd')) {
      width = 3840;
      height = 2160;
    } else if (lower.includes('2560x1440') || lower.includes('1440p') || lower.includes('qhd')) {
      width = 2560;
      height = 1440;
    } else if (lower.includes('1920x1080') || lower.includes('1080p') || lower.includes('fhd')) {
      width = 1920;
      height = 1080;
    } else if (lower.includes('1280x720') || lower.includes('720p')) {
      width = 1280;
      height = 720;
    }
  }

  const hasDims = width > 0 && height > 0;
  const aspectRatio = hasDims ? width / height : 1.7777;

  const isTripleByName =
    lower.includes('triple_ultrawide') ||
    lower.includes('triple-ultrawide') ||
    lower.includes('48:9') ||
    lower.includes('48-9') ||
    lower.includes('5760x1080');

  const isSuperByName =
    !isTripleByName &&
    (lower.includes('super_ultrawide') ||
      lower.includes('super-ultrawide') ||
      lower.includes('superwide') ||
      lower.includes('32:9') ||
      lower.includes('32-9') ||
      lower.includes('5120x1440') ||
      lower.includes('3840x1080'));

  const isUltrawideByName =
    !isTripleByName &&
    !isSuperByName &&
    (lower.includes('ultrawide') ||
      lower.includes('ultra-wide') ||
      lower.includes('21:9') ||
      lower.includes('21-9') ||
      lower.includes('3440x1440') ||
      lower.includes('2560x1080'));

  const isVerticalByName =
    /\b9[-_x:]16\b/.test(lower) ||
    lower.includes('vertical') ||
    lower.includes('portrait') ||
    lower.includes('shorts') ||
    lower.includes('reels') ||
    lower.includes('tiktok') ||
    lower.includes('1080x1920');

  const isSquareByName =
    /\b1[-_x:]1\b/.test(lower) ||
    lower.includes('quadrado') ||
    lower.includes('square') ||
    lower.includes('1080x1080');

  const is4_3ByName =
    /\b4[-_x:]3\b/.test(lower) ||
    lower.includes('1440x1080');

  const isTriple = isTripleByName || (hasDims && aspectRatio >= 4.5);
  const isSuper = !isTriple && (isSuperByName || (hasDims && aspectRatio >= 3.0));
  const isUltrawide = isTriple || isSuper || isUltrawideByName || (hasDims && aspectRatio >= 2.05);
  const isVertical = !isUltrawide && (isVerticalByName || (hasDims && aspectRatio <= 0.85));
  const isSquare = !isUltrawide && !isVertical && (isSquareByName || (hasDims && Math.abs(aspectRatio - 1.0) <= 0.12));
  const is4_3 = !isUltrawide && !isVertical && !isSquare && (is4_3ByName || (hasDims && Math.abs(aspectRatio - 1.333) <= 0.12));

  let aspectRatioKey: AspectRatioKey = '16:9';
  let aspectRatioLabel = '16:9 Widescreen';
  if (isTriple) {
    aspectRatioKey = '48:9';
    aspectRatioLabel = '48:9 Triple Ultrawide';
  } else if (isSuper) {
    aspectRatioKey = '32:9';
    aspectRatioLabel = '32:9 Super Ultrawide';
  } else if (isUltrawide) {
    aspectRatioKey = '21:9';
    aspectRatioLabel = '21:9 Ultrawide';
  } else if (isVertical) {
    aspectRatioKey = '9:16';
    aspectRatioLabel = '9:16 Vertical';
  } else if (isSquare) {
    aspectRatioKey = '1:1';
    aspectRatioLabel = '1:1 Quadrado';
  } else if (is4_3) {
    aspectRatioKey = '4:3';
    aspectRatioLabel = '4:3 Standard';
  }

  const is4K =
    !isUltrawide &&
    !isVertical &&
    !isSquare &&
    !is4_3 &&
    (/\b4k\b/.test(lower) || lower.includes('uhd') || lower.includes('2160p') || (hasDims && (width >= 3600 || height >= 2000)));

  const is1440p =
    !isUltrawide &&
    !isVertical &&
    !isSquare &&
    !is4_3 &&
    !is4K &&
    (lower.includes('1440p') || lower.includes('qhd') || (hasDims && height >= 1350 && height < 2000));

  const is720p =
    !isUltrawide &&
    !isVertical &&
    !isSquare &&
    !is4_3 &&
    !is4K &&
    !is1440p &&
    (lower.includes('720p') || lower.includes('1280x720') || (hasDims && height >= 680 && height < 1000));

  const is1080p =
    !isUltrawide &&
    !isVertical &&
    !isSquare &&
    !is4_3 &&
    !is4K &&
    !is1440p &&
    !is720p;

  let resolutionKey: ResolutionKey = '1080P';
  if (is4K || (hasDims && height >= 2000)) resolutionKey = '4K';
  else if (is1440p || (hasDims && height >= 1350)) resolutionKey = '1440P';
  else if (is720p || (hasDims && height >= 680 && height < 1000)) resolutionKey = '720P';
  else if (hasDims && height < 680) resolutionKey = 'SD';

  let formatKey: FormatKey = '1080P';
  let resolutionLabel = '1080P Full HD';

  if (isTriple) {
    formatKey = 'TRIPLE_ULTRAWIDE';
    resolutionLabel = 'Triple Ultrawide (48:9)';
  } else if (isSuper) {
    formatKey = 'SUPER_ULTRAWIDE';
    resolutionLabel = 'Super Ultrawide (32:9)';
  } else if (isUltrawide) {
    formatKey = 'ULTRAWIDE';
    resolutionLabel = 'Ultrawide (21:9)';
  } else if (isVertical) {
    formatKey = '9:16';
    resolutionLabel = height >= 2000 ? '4K Vertical (9:16)' : 'Vertical (9:16)';
  } else if (isSquare) {
    formatKey = '1:1';
    resolutionLabel = 'Quadrado (1:1)';
  } else if (is4_3) {
    formatKey = '4:3';
    resolutionLabel = 'Standard (4:3)';
  } else if (is4K) {
    formatKey = '4K';
    resolutionLabel = '4K UHD';
  } else if (is1440p) {
    formatKey = '1440P';
    resolutionLabel = '1440P QHD';
  } else if (is720p) {
    formatKey = '720P';
    resolutionLabel = '720P HD';
  }

  return {
    width,
    height,
    aspectRatio,
    aspectRatioKey,
    aspectRatioLabel,
    resolutionKey,
    formatKey,
    resolutionLabel,
    isUltrawide,
    is4K,
    is1440p,
    is1080p,
    is720p,
    isVertical,
    isSquare,
    is4_3,
  };
}
