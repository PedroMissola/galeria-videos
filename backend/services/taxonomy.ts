export type AspectRatioKey = '16:9' | '9:16' | '1:1' | '4:3' | '21:9' | '32:9' | '48:9' | 'unknown';

export type ResolutionKey = '4K' | '1440P' | '1080P' | '720P' | 'SD' | 'UNKNOWN';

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
  | 'TRIPLE_ULTRAWIDE'
  | 'CORRUPTED';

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
  isCorrupted: boolean;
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
  CORRUPTED: 'Corrompido (0×0)',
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
  if (upper === 'CORRUPTED') return 'CORRUPTED';

  return 'all';
}

/**
 * Classifies video technical format strictly from real pixel dimensions.
 * Never overrides real pixels with misleading filename prefixes (e.g. TRIPLE, SUPERWIDE, Vertical).
 * Missing/zero dimensions (0x0) are quarantined as CORRUPTED.
 */
export function classifyVideoSpecs(
  _fileName: string,
  rawWidth = 0,
  rawHeight = 0,
): ClassifiedSpecs {
  const width = Number(rawWidth) || 0;
  const height = Number(rawHeight) || 0;

  if (width <= 0 || height <= 0) {
    return {
      width: 0,
      height: 0,
      aspectRatio: 0,
      aspectRatioKey: 'unknown',
      aspectRatioLabel: 'Corrompido (0×0)',
      resolutionKey: 'UNKNOWN',
      formatKey: 'CORRUPTED',
      resolutionLabel: 'Corrompido (0×0)',
      isUltrawide: false,
      is4K: false,
      is1440p: false,
      is1080p: false,
      is720p: false,
      isVertical: false,
      isSquare: false,
      is4_3: false,
      isCorrupted: true,
    };
  }

  const aspectRatio = width / height;

  const isTriple = aspectRatio >= 4.0;
  const isSuper = !isTriple && aspectRatio >= 3.0;
  const isUltrawide = isTriple || isSuper || aspectRatio >= 2.1;
  const isVertical = !isUltrawide && aspectRatio <= 0.75;
  const isSquare = !isUltrawide && !isVertical && aspectRatio >= 0.9 && aspectRatio <= 1.1;
  const is4_3 = !isUltrawide && !isVertical && !isSquare && aspectRatio >= 1.25 && aspectRatio <= 1.45;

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

  const is4K = !isUltrawide && !isVertical && !isSquare && !is4_3 && width >= 3840 && height >= 2160;
  const is1440p = !isUltrawide && !isVertical && !isSquare && !is4_3 && !is4K && height >= 1440;
  const is720p = !isUltrawide && !isVertical && !isSquare && !is4_3 && !is4K && !is1440p && height >= 720 && height < 1000;
  const is1080p = !isUltrawide && !isVertical && !isSquare && !is4_3 && !is4K && !is1440p && !is720p && height >= 1000;

  let resolutionKey: ResolutionKey = 'SD';
  if (width >= 3840 && height >= 2160) resolutionKey = '4K';
  else if (height >= 1440) resolutionKey = '1440P';
  else if (height >= 1000) resolutionKey = '1080P';
  else if (height >= 720) resolutionKey = '720P';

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
  } else if (resolutionKey === 'SD') {
    resolutionLabel = 'SD (<720p)';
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
    isCorrupted: false,
  };
}
