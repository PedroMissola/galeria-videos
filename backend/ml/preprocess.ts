export interface RawInventoryVideo {
  name: string;
  resolution: string;
  aspect_ratio: number | null;
  type: string;
}

export type TechnicalFormat =
  | 'Normal 16:9'
  | 'Ultrawide'
  | 'Super Ultrawide'
  | 'Triple Ultrawide'
  | 'Vertical 9:16'
  | 'Square 1:1'
  | 'Standard 4:3'
  | 'Corrupted';

export type TechnicalQuality = '4K' | '1440p' | '1080p' | '720p' | 'SD' | 'Unknown';

export interface FormatMismatchInfo {
  diverged: boolean;
  claimed_format: string | null;
  real_format: TechnicalFormat;
  reason: string | null;
}

export interface PreprocessedVideo {
  raw_name: string;
  clean_name: string;
  theme_stem: string;
  resolution: string;
  width: number;
  height: number;
  aspect_ratio: number | null;
  status: 'valid' | 'corrupted';
  format: TechnicalFormat;
  quality: TechnicalQuality;
  mismatch: FormatMismatchInfo;
  original_type: string;
}

export function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function parseResolution(resolution: string): { width: number; height: number } {
  const m = String(resolution || '').match(/(\d+)\s*[xX×]\s*(\d+)/);
  if (!m) return { width: 0, height: 0 };
  return {
    width: Number(m[1]) || 0,
    height: Number(m[2]) || 0,
  };
}

export function classifyTechnicalTruth(
  rawName: string,
  width: number,
  height: number,
  aspectRatioInput: number | null,
): {
  status: 'valid' | 'corrupted';
  format: TechnicalFormat;
  quality: TechnicalQuality;
  aspect_ratio: number | null;
  mismatch: FormatMismatchInfo;
} {
  if (width <= 0 || height <= 0 || aspectRatioInput === null || Number.isNaN(aspectRatioInput)) {
    return {
      status: 'corrupted',
      format: 'Corrupted',
      quality: 'Unknown',
      aspect_ratio: null,
      mismatch: {
        diverged: false,
        claimed_format: null,
        real_format: 'Corrupted',
        reason: 'Dimensões inválidas (0x0 ou aspect_ratio nulo) — enviado para quarentena',
      },
    };
  }

  const ar = Number((width / height).toFixed(2));
  let format: TechnicalFormat = 'Normal 16:9';
  if (ar >= 4.0) format = 'Triple Ultrawide';
  else if (ar >= 3.0) format = 'Super Ultrawide';
  else if (ar >= 2.1) format = 'Ultrawide';
  else if (ar <= 0.75) format = 'Vertical 9:16';
  else if (ar >= 0.9 && ar <= 1.1) format = 'Square 1:1';
  else if (ar >= 1.25 && ar <= 1.45) format = 'Standard 4:3';
  else format = 'Normal 16:9';

  let quality: TechnicalQuality = 'SD';
  if (width >= 3840 && height >= 2160) quality = '4K';
  else if (height >= 1440) quality = '1440p';
  else if (height >= 1000) quality = '1080p';
  else if (height >= 720) quality = '720p';

  const mismatch = detectNameFormatMismatch(rawName, format, quality, width, height);

  return {
    status: 'valid',
    format,
    quality,
    aspect_ratio: ar,
    mismatch,
  };
}

export function detectNameFormatMismatch(
  rawName: string,
  realFormat: TechnicalFormat,
  realQuality: TechnicalQuality,
  width: number,
  height: number,
): FormatMismatchInfo {
  const upper = rawName.toUpperCase();

  if (/(^|[\s_-])TRIPLE([\s_-]|$)/.test(upper) && realFormat !== 'Triple Ultrawide') {
    return {
      diverged: true,
      claimed_format: 'Triple Ultrawide',
      real_format: realFormat,
      reason: `Nome indica TRIPLE, mas resolução real é ${width}x${height} (${realFormat})`,
    };
  }

  if (
    (/(^|[\s_-])SUPER[\s_-]?ULTRAWIDE/.test(upper) ||
      /(^|[\s_-])SUPERWIDE\d*/.test(upper) ||
      /^SUPER[\s_-]/.test(upper)) &&
    realFormat !== 'Super Ultrawide'
  ) {
    return {
      diverged: true,
      claimed_format: 'Super Ultrawide',
      real_format: realFormat,
      reason: `Nome indica SUPER/SUPERWIDE, mas resolução real é ${width}x${height} (${realFormat})`,
    };
  }

  if (
    /(^|[\s_-])ULTRAWIDE/.test(upper) &&
    !/(TRIPLE|SUPER)/.test(upper) &&
    realFormat !== 'Ultrawide'
  ) {
    return {
      diverged: true,
      claimed_format: 'Ultrawide',
      real_format: realFormat,
      reason: `Nome indica ULTRAWIDE, mas resolução real é ${width}x${height} (${realFormat})`,
    };
  }

  if (
    (/^(4K|2160P)[\s_-]/.test(upper) && (realFormat !== 'Normal 16:9' || realQuality !== '4K')) ||
    (/^1080P[\s_-]/.test(upper) && realFormat !== 'Normal 16:9')
  ) {
    const claimed =
      upper.startsWith('4K') || upper.startsWith('2160P')
        ? 'Normal 16:9 (4K)'
        : 'Normal 16:9 (1080p)';
    return {
      diverged: true,
      claimed_format: claimed,
      real_format: realFormat,
      reason: `Prefixo de nome indica ${claimed}, mas resolução real é ${width}x${height} (${realFormat} ${realQuality})`,
    };
  }

  return {
    diverged: false,
    claimed_format: null,
    real_format: realFormat,
    reason: null,
  };
}

const STEM_STRIP_TOKENS = new Set([
  '4k', '1080p', '1080', '720p', '1440p', '2k', 'uhd', 'hd', 'fhd',
  'ultrawide', 'super', 'triple', 'superwide', 'wide', 'normal',
  'worshipwide', 'prt', 'pt', 'en', 'eng', 'br',
  'blue', 'green', 'red', 'yellow', 'purple', 'orange', 'black', 'white',
  'gray', 'grey', 'brown', 'pink', 'teal', 'gold', 'golden', 'cyan',
  'magenta', 'violet', 'indigo', 'silver', 'bronze', 'amber', 'beige',
  'navy', 'sky', 'slate', 'hot', 'greenish', 'bluish', 'reddish',
  'vermelho', 'azul', 'verde', 'amarelo', 'roxo', 'laranja', 'preto',
  'branco', 'cinza', 'marrom', 'rosa', 'dourado', 'terra', 'moss',
  'sand', 'taupe', 'colored', 'colors', 'color', 'multicolor', 'rainbow',
  'warm', 'cool', 'dark', 'light', 'bright', 'pastel', 'monochrome',
  'and', 'with', 'the', 'of', 'in', 'on', 'to', 'v1', 'v2', 'v3',
  '50%', '50', '01', '02', '03', '04', '05', '06', '07', '08', '09', '10',
]);

export function normalizeVideoName(rawName: string): { clean_name: string; theme_stem: string } {
  let s = rawName.trim();

  s = s.replace(/(\.(mp4|mov|mkv|webm|avi))+$/gi, '');
  s = s.replace(/[\s_-]*worshipwide([\s_-]*\d+)?$/gi, '');
  s = s.replace(/[\s_-]+worshipwide[\s_-]+/gi, ' ');
  s = s.replace(/_\d+$/g, '');
  s = s.replace(/[_]+/g, ' ');

  s = s
    .replace(/\bcoutdown\b/gi, 'Countdown')
    .replace(/\bcontador\b/gi, 'Countdown')
    .replace(/\btera\b/gi, 'Terra')
    .replace(/\bpaiting\b/gi, 'Painting')
    .replace(/\bambar\b/gi, 'Amber')
    .replace(/\bbege\b/gi, 'Beige')
    .replace(/\bsuperwide\d*\b/gi, '')
    .replace(/\b1080p\d+\b/gi, '1080p')
    .replace(/\b4k\d+\b/gi, '4K');

  s = s.replace(
    /^(triple[\s_-]+ultrawide|super[\s_-]+ultrawide|triple|super|ultrawide|4k|2160p|1440p|1080p|720p)[\s_-]+/gi,
    '',
  );
  s = s.replace(
    /^(triple[\s_-]+ultrawide|super[\s_-]+ultrawide|triple|super|ultrawide|4k|2160p|1440p|1080p|720p)[\s_-]+/gi,
    '',
  );

  const cleanTokens = s
    .replace(/[_]+/g, ' ')
    .replace(/[-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((t) => t.length > 0 && t.toLowerCase() !== 'worshipwide');

  const clean_name = cleanTokens.join(' ') || rawName.replace(/\.[^.]+$/, '');

  const stemTokens = cleanTokens.filter((tok) => {
    const low = stripDiacritics(tok).toLowerCase();
    if (STEM_STRIP_TOKENS.has(low)) return false;
    if (/^\d{1,3}$/.test(low)) return false;
    if (/^vol\d*$/i.test(low)) return false;
    return true;
  });

  const theme_stem = (stemTokens.length > 0 ? stemTokens : cleanTokens)
    .map((t) => stripDiacritics(t).toLowerCase())
    .join(' ');

  return { clean_name, theme_stem };
}

export function preprocessInventory(rawItems: RawInventoryVideo[]): PreprocessedVideo[] {
  return rawItems.map((item) => {
    const { width, height } = parseResolution(item.resolution);
    const tech = classifyTechnicalTruth(item.name, width, height, item.aspect_ratio);
    const { clean_name, theme_stem } = normalizeVideoName(item.name);

    return {
      raw_name: item.name,
      clean_name,
      theme_stem,
      resolution: item.resolution,
      width,
      height,
      aspect_ratio: tech.aspect_ratio,
      status: tech.status,
      format: tech.format,
      quality: tech.quality,
      mismatch: tech.mismatch,
      original_type: item.type,
    };
  });
}
