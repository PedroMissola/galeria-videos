import React from 'react';

export interface StudioVideoConfig {
  // 1. Output
  outputWidth: number;
  outputHeight: number;
  aspectPreset: '16:9' | '21:9' | '32:9' | '9:16' | '4:3' | '1:1' | 'custom';
  frameRate: 24 | 30 | 60 | 120;
  latencyMode: 'realtime' | 'balanced' | 'quality';

  // 2. Scaling
  fillMode: 'contain' | 'cover' | 'fill' | 'none' | 'scale-down';
  alignX: 'left' | 'center' | 'right';
  alignY: 'top' | 'center' | 'bottom';
  padding: number;
  zoom: number;
  offsetX: number;
  offsetY: number;

  // 3. Quality (browser-side)
  imageRendering: 'auto' | 'pixelated' | 'crisp-edges';
  videoQualityPreset: 'low' | 'medium' | 'high' | 'max' | 'lossless';

  // 4. Color (browser-side filters)
  brightness: number; // 0-200 (100 = normal)
  contrast: number; // 0-200 (100 = normal)
  saturation: number; // 0-200 (100 = normal)
  hueRotate: number; // -180 a +180
  blur: number; // 0-20px
  sepia: number; // 0-100

  // 5. Audio
  volume: number; // 0-1.5
  isMuted: boolean;

  // 6. Playback
  loopMode: 'none' | 'single' | 'playlist';
  playbackRate: number; // 0.25-4
  preservePitch: boolean;
  transition: 'cut' | 'fade' | 'dissolve' | 'black';
  transitionDurationMs: number;

  // 7. Overlays
  showSafeArea: boolean;
  showGrid: boolean;
  showTimecode: boolean;
  showTitle: boolean;
  backgroundColor: string;

  // Metadata
  presetName?: string;
}

export const DEFAULT_STUDIO_CONFIG: StudioVideoConfig = {
  outputWidth: 1920,
  outputHeight: 1080,
  aspectPreset: '16:9',
  frameRate: 60,
  latencyMode: 'balanced',

  fillMode: 'contain',
  alignX: 'center',
  alignY: 'center',
  padding: 0,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,

  imageRendering: 'auto',
  videoQualityPreset: 'high',

  brightness: 100,
  contrast: 100,
  saturation: 100,
  hueRotate: 0,
  blur: 0,
  sepia: 0,

  volume: 1,
  isMuted: true,

  loopMode: 'single',
  playbackRate: 1,
  preservePitch: true,
  transition: 'fade',
  transitionDurationMs: 1000,

  showSafeArea: false,
  showGrid: false,
  showTimecode: false,
  showTitle: false,
  backgroundColor: '#000000',
};

export const ASPECT_PRESET_DIMENSIONS: Record<
  string,
  { width: number; height: number; label: string; desc: string }
> = {
  '16:9': { width: 1920, height: 1080, label: '16:9 Widescreen', desc: 'Padrão Full HD (1920×1080)' },
  '21:9': { width: 2560, height: 1080, label: '21:9 Ultrawide', desc: 'Monitores ultrawide e templos (2560×1080)' },
  '32:9': { width: 3840, height: 1080, label: '32:9 Super Ultrawide', desc: 'Paredes de LED triplas / panorâmico (3840×1080)' },
  '4:3': { width: 1440, height: 1080, label: '4:3 Standard', desc: 'Formato clássico / projetores (1440×1080)' },
  '1:1': { width: 1080, height: 1080, label: '1:1 Quadrado', desc: 'Retorno de palco / totens quadrados (1080×1080)' },
  '9:16': { width: 1080, height: 1920, label: '9:16 Vertical', desc: 'Totens verticais / modo retrato (1080×1920)' },
};

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const STORAGE_KEY = 'studio_video_config_v1';

export function areConfigsEqual(a: StudioVideoConfig, b: StudioVideoConfig): boolean {
  if (!a || !b) return a === b;
  return (
    a.aspectPreset === b.aspectPreset &&
    a.outputWidth === b.outputWidth &&
    a.outputHeight === b.outputHeight &&
    a.fillMode === b.fillMode &&
    a.alignX === b.alignX &&
    a.alignY === b.alignY &&
    a.padding === b.padding &&
    a.zoom === b.zoom &&
    a.offsetX === b.offsetX &&
    a.offsetY === b.offsetY &&
    a.imageRendering === b.imageRendering &&
    a.videoQualityPreset === b.videoQualityPreset &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.saturation === b.saturation &&
    a.hueRotate === b.hueRotate &&
    a.blur === b.blur &&
    a.sepia === b.sepia &&
    a.volume === b.volume &&
    a.isMuted === b.isMuted &&
    a.loopMode === b.loopMode &&
    a.playbackRate === b.playbackRate &&
    a.preservePitch === b.preservePitch &&
    a.transition === b.transition &&
    a.transitionDurationMs === b.transitionDurationMs &&
    a.showSafeArea === b.showSafeArea &&
    a.showGrid === b.showGrid &&
    a.showTimecode === b.showTimecode &&
    a.showTitle === b.showTitle &&
    a.backgroundColor === b.backgroundColor &&
    a.latencyMode === b.latencyMode
  );
}

export function getChangedConfigKeys(preview: StudioVideoConfig, live: StudioVideoConfig): string[] {
  if (!preview || !live) return [];
  const changes: string[] = [];
  if (
    preview.aspectPreset !== live.aspectPreset ||
    preview.outputWidth !== live.outputWidth ||
    preview.outputHeight !== live.outputHeight
  ) {
    changes.push(`Proporção ${preview.aspectPreset} (${preview.outputWidth}×${preview.outputHeight})`);
  }
  if (preview.fillMode !== live.fillMode) changes.push(`Preenchimento (${preview.fillMode})`);
  if (preview.alignX !== live.alignX || preview.alignY !== live.alignY) {
    changes.push(`Alinhamento (${preview.alignX}/${preview.alignY})`);
  }
  if (preview.zoom !== live.zoom) changes.push(`Zoom (${preview.zoom}×)`);
  if (preview.offsetX !== live.offsetX || preview.offsetY !== live.offsetY) {
    changes.push(`Posição (X:${preview.offsetX} Y:${preview.offsetY})`);
  }
  if (preview.padding !== live.padding) changes.push(`Margem (${preview.padding}px)`);
  if (preview.brightness !== live.brightness) changes.push(`Brilho (${preview.brightness}%)`);
  if (preview.contrast !== live.contrast) changes.push(`Contraste (${preview.contrast}%)`);
  if (preview.saturation !== live.saturation) changes.push(`Saturação (${preview.saturation}%)`);
  if (preview.hueRotate !== live.hueRotate) changes.push(`Matiz (${preview.hueRotate}°)`);
  if (preview.blur !== live.blur) changes.push(`Desfoque (${preview.blur}px)`);
  if (preview.sepia !== live.sepia) changes.push(`Sépia (${preview.sepia}%)`);
  if (preview.isMuted !== live.isMuted) changes.push(preview.isMuted ? 'Mudo' : 'Com Áudio');
  if (preview.volume !== live.volume) changes.push(`Volume (${Math.round(preview.volume * 100)}%)`);
  if (preview.playbackRate !== live.playbackRate) changes.push(`Velocidade (${preview.playbackRate}×)`);
  if (preview.loopMode !== live.loopMode) changes.push(`Loop (${preview.loopMode})`);
  if (preview.showSafeArea !== live.showSafeArea) changes.push(preview.showSafeArea ? 'Safe Area Ativo' : 'Safe Area Oculto');
  if (preview.showGrid !== live.showGrid) changes.push(preview.showGrid ? 'Grade Ativa' : 'Grade Oculta');
  if (preview.showTimecode !== live.showTimecode) changes.push(preview.showTimecode ? 'Timecode Ativo' : 'Timecode Oculto');
  if (preview.showTitle !== live.showTitle) changes.push(preview.showTitle ? 'Título Ativo' : 'Título Oculto');
  if (preview.backgroundColor !== live.backgroundColor) changes.push(`Fundo (${preview.backgroundColor})`);
  if (preview.latencyMode !== live.latencyMode) changes.push(`Latência (${preview.latencyMode})`);
  return changes;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadStudioConfig(): StudioVideoConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STUDIO_CONFIG };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_STUDIO_CONFIG };
    const merged: StudioVideoConfig = { ...DEFAULT_STUDIO_CONFIG, ...parsed };
    merged.outputWidth = Math.round(clampNum(merged.outputWidth, 160, 7680, DEFAULT_STUDIO_CONFIG.outputWidth));
    merged.outputHeight = Math.round(clampNum(merged.outputHeight, 160, 7680, DEFAULT_STUDIO_CONFIG.outputHeight));
    merged.zoom = clampNum(merged.zoom, 0.25, 4, DEFAULT_STUDIO_CONFIG.zoom);
    merged.offsetX = clampNum(merged.offsetX, -2000, 2000, DEFAULT_STUDIO_CONFIG.offsetX);
    merged.offsetY = clampNum(merged.offsetY, -2000, 2000, DEFAULT_STUDIO_CONFIG.offsetY);
    merged.padding = clampNum(merged.padding, 0, 500, DEFAULT_STUDIO_CONFIG.padding);
    merged.brightness = clampNum(merged.brightness, 0, 200, DEFAULT_STUDIO_CONFIG.brightness);
    merged.contrast = clampNum(merged.contrast, 0, 200, DEFAULT_STUDIO_CONFIG.contrast);
    merged.saturation = clampNum(merged.saturation, 0, 200, DEFAULT_STUDIO_CONFIG.saturation);
    merged.hueRotate = clampNum(merged.hueRotate, -180, 180, DEFAULT_STUDIO_CONFIG.hueRotate);
    merged.blur = clampNum(merged.blur, 0, 20, DEFAULT_STUDIO_CONFIG.blur);
    merged.sepia = clampNum(merged.sepia, 0, 100, DEFAULT_STUDIO_CONFIG.sepia);
    merged.volume = clampNum(merged.volume, 0, 1, DEFAULT_STUDIO_CONFIG.volume);
    merged.playbackRate = clampNum(merged.playbackRate, 0.25, 4, DEFAULT_STUDIO_CONFIG.playbackRate);
    merged.transitionDurationMs = clampNum(
      merged.transitionDurationMs,
      0,
      10000,
      DEFAULT_STUDIO_CONFIG.transitionDurationMs,
    );
    return merged;
  } catch {
    return { ...DEFAULT_STUDIO_CONFIG };
  }
}

export function saveStudioConfig(config: StudioVideoConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch (err) {
    console.warn('Erro ao salvar configuração de estúdio:', err);
  }
}

/**
 * Gera a string CSS `filter` a partir dos ajustes de cor
 */
export function configToCssFilter(c: StudioVideoConfig): string {
  const filters: string[] = [];
  if (c.brightness !== 100) filters.push(`brightness(${c.brightness}%)`);
  if (c.contrast !== 100) filters.push(`contrast(${c.contrast}%)`);
  if (c.saturation !== 100) filters.push(`saturate(${c.saturation}%)`);
  if (c.hueRotate !== 0) filters.push(`hue-rotate(${c.hueRotate}deg)`);
  if (c.blur > 0) filters.push(`blur(${c.blur}px)`);
  if (c.sepia > 0) filters.push(`sepia(${c.sepia}%)`);
  return filters.length ? filters.join(' ') : 'none';
}

/**
 * Gera o CSS object-fit / object-position a partir da config
 */
export function configToObjectFit(c: StudioVideoConfig): {
  objectFit: React.CSSProperties['objectFit'];
  objectPosition: string;
} {
  return {
    objectFit: c.fillMode,
    objectPosition: `${c.alignX === 'left' ? '0%' : c.alignX === 'right' ? '100%' : '50%'} ${
      c.alignY === 'top' ? '0%' : c.alignY === 'bottom' ? '100%' : '50%'
    }`,
  };
}
