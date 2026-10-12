import React, { useState } from 'react';
import {
  Settings,
  ChevronDown,
  ChevronRight,
  Palette,
  Monitor,
  Volume2,
  Play,
  Layers,
  Ruler,
  Zap,
  Copy,
  Check,
  Info,
  Sparkles,
} from 'lucide-react';
import {
  type StudioVideoConfig,
  type StudioPreset,
  STUDIO_PRESETS,
} from '../services/studioConfig';

interface StudioSettingsPanelProps {
  config: StudioVideoConfig;
  onChange: (config: StudioVideoConfig) => void;
  onApplyPreset: (preset: StudioPreset) => void;
}

type SectionId = 'presets' | 'output' | 'scaling' | 'color' | 'audio' | 'playback' | 'overlays' | 'obs';

export const StudioSettingsPanel: React.FC<StudioSettingsPanelProps> = ({
  config,
  onChange,
  onApplyPreset,
}) => {
  const [openSections, setOpenSections] = useState<Set<SectionId>>(
    new Set(['presets']),
  );
  const [copied, setCopied] = useState(false);

  const toggleSection = (id: SectionId) => {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const update = <K extends keyof StudioVideoConfig>(key: K, value: StudioVideoConfig[K]) => {
    onChange({ ...config, [key]: value });
  };

  const SectionHeader: React.FC<{ id: SectionId; icon: React.ReactNode; title: string; badge?: string }> = ({
    id,
    icon,
    title,
    badge,
  }) => {
    const isOpen = openSections.has(id);
    return (
      <button
        onClick={() => toggleSection(id)}
        className="cursor-pointer w-full flex items-center justify-between px-3 py-2.5 hover:bg-zinc-800/40 transition-colors rounded-lg text-left"
      >
        <div className="flex items-center gap-2">
          {isOpen ? <ChevronDown className="w-3.5 h-3.5 text-zinc-500" /> : <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />}
          <span className="text-zinc-400">{icon}</span>
          <span className="text-xs font-semibold text-zinc-200">{title}</span>
          {badge && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30">
              {badge}
            </span>
          )}
        </div>
      </button>
    );
  };

  const Slider: React.FC<{
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    unit?: string;
    onChange: (v: number) => void;
  }> = ({ label, value, min, max, step = 1, unit = '', onChange: onSliderChange }) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <label className="text-[11px] text-zinc-400">{label}</label>
        <span className="text-[11px] font-mono text-zinc-300">
          {value}{unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onSliderChange(Number(e.target.value))}
        className="w-full h-1 bg-zinc-800 rounded appearance-none cursor-pointer accent-blue-500"
      />
    </div>
  );

  const Toggle: React.FC<{
    label: string;
    value: boolean;
    onChange: (v: boolean) => void;
  }> = ({ label, value, onChange: onToggleChange }) => (
    <div className="flex items-center justify-between">
      <label className="text-[11px] text-zinc-400">{label}</label>
      <button
        onClick={() => onToggleChange(!value)}
        className={`cursor-pointer relative w-9 h-5 rounded-full transition-colors ${
          value ? 'bg-blue-600' : 'bg-zinc-700'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
            value ? 'translate-x-4' : ''
          }`}
        />
      </button>
    </div>
  );

  const Select: React.FC<{
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange: (v: string) => void;
  }> = ({ label, value, options, onChange: onSelectChange }) => (
    <div className="space-y-1">
      <label className="text-[11px] text-zinc-400">{label}</label>
      <select
        value={value}
        onChange={(e) => onSelectChange(e.target.value)}
        className="cursor-pointer w-full text-xs bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-blue-500/60"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );

  const obsCheatSheet = `OBS Studio — Configurações Recomendadas

📍 Onde: Configurações → Saída → Transmissão
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Encoder:           NVENC H.264 (NVIDIA) / x264 (CPU)
Taxa de bits:      6000 Kbps (1080p60) / 20000 Kbps (4K)
Keyframe:          2 segundos
Preset:            Quality (NVENC) / medium (x264)
Perfil:            High
Look-ahead:        Desligado (baixa latência)
Psycho Visual:     Ligado

📍 Onde: Configurações → Avançado → Vídeo
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Espaço de cor:     BT.709
Faixa de cor:      Full
Renderizador:      Direct3D 11
Formato de cor:    NV12 (8-bit) / P010 (10-bit)

📍 Fonte Browser no OBS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Largura:           ${config.outputWidth}
Altura:            ${config.outputHeight}
FPS customizado:   ${config.frameRate}
✅ Controlar áudio via OBS
✅ Desligar fonte quando não visível (opcional)`;

  const handleCopyObs = () => {
    navigator.clipboard.writeText(obsCheatSheet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="bg-zinc-900/90 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 border-b border-zinc-800 bg-zinc-950/60 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Settings className="w-4 h-4 text-blue-400" />
          <span className="text-sm font-semibold text-zinc-100">Configuração de Vídeo</span>
        </div>
        {config.presetName && (
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30">
            {config.presetName}
          </span>
        )}
      </div>

      <div className="p-2 space-y-0.5 max-h-[calc(100vh-280px)] overflow-y-auto">
        {/* ═══════ 1. PRESETS ═══════ */}
        <SectionHeader id="presets" icon={<Sparkles className="w-3.5 h-3.5" />} title="Presets Rápidos" />
        {openSections.has('presets') && (
          <div className="px-2 pb-3 grid grid-cols-2 gap-1.5">
            {STUDIO_PRESETS.map((preset) => (
              <button
                key={preset.id}
                onClick={() => onApplyPreset(preset)}
                className="cursor-pointer text-left p-2.5 rounded-xl bg-zinc-950/60 hover:bg-zinc-950 border border-zinc-800/80 hover:border-blue-500/40 transition-all group"
                title={preset.description}
              >
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="text-base">{preset.emoji}</span>
                  <span className="text-[11px] font-semibold text-zinc-200 group-hover:text-blue-300 transition-colors">
                    {preset.name}
                  </span>
                </div>
                <p className="text-[10px] text-zinc-500 leading-tight line-clamp-2">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>
        )}

        {/* ═══════ 2. OUTPUT ═══════ */}
        <SectionHeader
          id="output"
          icon={<Monitor className="w-3.5 h-3.5" />}
          title="Saída"
          badge={`${config.outputWidth}×${config.outputHeight}`}
        />
        {openSections.has('output') && (
          <div className="px-3 pb-3 space-y-3">
            <Select
              label="Proporção"
              value={config.aspectPreset}
              options={[
                { value: '16:9', label: '16:9 — Widescreen padrão' },
                { value: '21:9', label: '21:9 — Ultrawide' },
                { value: '32:9', label: '32:9 — Super Ultrawide' },
                { value: '9:16', label: '9:16 — Vertical' },
                { value: '4:3', label: '4:3 — Standard' },
                { value: '1:1', label: '1:1 — Quadrado' },
              ]}
              onChange={(v) => {
                const dims: Record<string, [number, number]> = {
                  '16:9': [1920, 1080],
                  '21:9': [2560, 1080],
                  '32:9': [3840, 1080],
                  '9:16': [1080, 1920],
                  '4:3': [1440, 1080],
                  '1:1': [1080, 1080],
                };
                const [w, h] = dims[v] ?? [1920, 1080];
                onChange({ ...config, aspectPreset: v as any, outputWidth: w, outputHeight: h });
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-zinc-400">Largura (px)</label>
                <input
                  type="number"
                  min={320}
                  max={7680}
                  step={2}
                  value={config.outputWidth}
                  onChange={(e) => update('outputWidth', Number(e.target.value))}
                  className="w-full text-xs font-mono bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-blue-500/60"
                />
              </div>
              <div>
                <label className="text-[11px] text-zinc-400">Altura (px)</label>
                <input
                  type="number"
                  min={240}
                  max={4320}
                  step={2}
                  value={config.outputHeight}
                  onChange={(e) => update('outputHeight', Number(e.target.value))}
                  className="w-full text-xs font-mono bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-blue-500/60"
                />
              </div>
            </div>
            <Select
              label="Taxa de Quadros (recomendado para o OBS)"
              value={String(config.frameRate)}
              options={[
                { value: '24', label: '24 fps — Cinema' },
                { value: '30', label: '30 fps — Padrão' },
                { value: '60', label: '60 fps — Smooth' },
                { value: '120', label: '120 fps — Ultra' },
              ]}
              onChange={(v) => update('frameRate', Number(v) as any)}
            />
            <Select
              label="Modo de Latência"
              value={config.latencyMode}
              options={[
                { value: 'realtime', label: 'Realtime — Menor latência' },
                { value: 'balanced', label: 'Balanceado — Recomendado' },
                { value: 'quality', label: 'Qualidade — Máxima' },
              ]}
              onChange={(v) => update('latencyMode', v as any)}
            />
          </div>
        )}

        {/* ═══════ 3. SCALING / ENQUADRAMENTO ═══════ */}
        <SectionHeader id="scaling" icon={<Ruler className="w-3.5 h-3.5" />} title="Enquadramento" />
        {openSections.has('scaling') && (
          <div className="px-3 pb-3 space-y-3">
            <Select
              label="Preenchimento (Fill Mode)"
              value={config.fillMode}
              options={[
                { value: 'contain', label: 'Contain — Cabe inteiro (letterbox)' },
                { value: 'cover', label: 'Cover — Preenche cortando' },
                { value: 'fill', label: 'Fill — Estica para preencher' },
                { value: 'none', label: 'None — Tamanho original' },
                { value: 'scale-down', label: 'Scale-Down — Encolhe se necessário' },
              ]}
              onChange={(v) => update('fillMode', v as any)}
            />
            <div className="grid grid-cols-2 gap-2">
              <Select
                label="Alinhamento Horizontal"
                value={config.alignX}
                options={[
                  { value: 'left', label: 'Esquerda' },
                  { value: 'center', label: 'Centro' },
                  { value: 'right', label: 'Direita' },
                ]}
                onChange={(v) => update('alignX', v as any)}
              />
              <Select
                label="Alinhamento Vertical"
                value={config.alignY}
                options={[
                  { value: 'top', label: 'Topo' },
                  { value: 'center', label: 'Centro' },
                  { value: 'bottom', label: 'Base' },
                ]}
                onChange={(v) => update('alignY', v as any)}
              />
            </div>
            <Slider
              label="Margem (padding)"
              value={config.padding}
              min={0}
              max={100}
              unit="px"
              onChange={(v) => update('padding', v)}
            />
            <Slider
              label="Zoom"
              value={config.zoom}
              min={0.5}
              max={2}
              step={0.05}
              unit="×"
              onChange={(v) => update('zoom', v)}
            />
            <div className="grid grid-cols-2 gap-2">
              <Slider
                label="Offset X"
                value={config.offsetX}
                min={-500}
                max={500}
                unit="px"
                onChange={(v) => update('offsetX', v)}
              />
              <Slider
                label="Offset Y"
                value={config.offsetY}
                min={-500}
                max={500}
                unit="px"
                onChange={(v) => update('offsetY', v)}
              />
            </div>
            <Select
              label="Interpolação (qualidade da escala)"
              value={config.imageRendering}
              options={[
                { value: 'auto', label: 'Auto — Suave (recomendado)' },
                { value: 'crisp-edges', label: 'Crisp-Edges — Nitidez' },
                { value: 'pixelated', label: 'Pixelated — Pixel Art' },
              ]}
              onChange={(v) => update('imageRendering', v as any)}
            />
          </div>
        )}

        {/* ═══════ 4. COLOR ═══════ */}
        <SectionHeader id="color" icon={<Palette className="w-3.5 h-3.5" />} title="Cor e Aparência" />
        {openSections.has('color') && (
          <div className="px-3 pb-3 space-y-3">
            <Slider
              label="Brilho"
              value={config.brightness}
              min={0}
              max={200}
              unit="%"
              onChange={(v) => update('brightness', v)}
            />
            <Slider
              label="Contraste"
              value={config.contrast}
              min={0}
              max={200}
              unit="%"
              onChange={(v) => update('contrast', v)}
            />
            <Slider
              label="Saturação"
              value={config.saturation}
              min={0}
              max={200}
              unit="%"
              onChange={(v) => update('saturation', v)}
            />
            <Slider
              label="Matiz (Hue)"
              value={config.hueRotate}
              min={-180}
              max={180}
              unit="°"
              onChange={(v) => update('hueRotate', v)}
            />
            <Slider
              label="Desfoque (Blur)"
              value={config.blur}
              min={0}
              max={20}
              step={0.5}
              unit="px"
              onChange={(v) => update('blur', v)}
            />
            <Slider
              label="Sepia"
              value={config.sepia}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => update('sepia', v)}
            />

            <div className="pt-2 border-t border-zinc-800/60 flex items-center justify-between">
              <label className="text-[11px] text-zinc-400">Cor de fundo (letterbox)</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={config.backgroundColor}
                  onChange={(e) => update('backgroundColor', e.target.value)}
                  className="cursor-pointer w-8 h-6 rounded border border-zinc-700 bg-transparent"
                />
                <span className="text-[10px] font-mono text-zinc-500">{config.backgroundColor}</span>
              </div>
            </div>

            <button
              onClick={() =>
                onChange({
                  ...config,
                  brightness: 100,
                  contrast: 100,
                  saturation: 100,
                  hueRotate: 0,
                  blur: 0,
                  sepia: 0,
                })
              }
              className="cursor-pointer w-full text-[11px] text-zinc-400 hover:text-zinc-200 py-1.5 rounded-lg border border-zinc-800 hover:border-zinc-700 transition-colors"
            >
              Resetar ajustes de cor
            </button>
          </div>
        )}

        {/* ═══════ 5. AUDIO ═══════ */}
        <SectionHeader id="audio" icon={<Volume2 className="w-3.5 h-3.5" />} title="Áudio" />
        {openSections.has('audio') && (
          <div className="px-3 pb-3 space-y-3">
            <Toggle
              label="Mudo (mute)"
              value={config.isMuted}
              onChange={(v) => update('isMuted', v)}
            />
            <Slider
              label="Volume Master"
              value={Math.round(config.volume * 100)}
              min={0}
              max={150}
              unit="%"
              onChange={(v) => update('volume', v / 100)}
            />
          </div>
        )}

        {/* ═══════ 6. PLAYBACK ═══════ */}
        <SectionHeader id="playback" icon={<Play className="w-3.5 h-3.5" />} title="Reprodução" />
        {openSections.has('playback') && (
          <div className="px-3 pb-3 space-y-3">
            <Select
              label="Modo de Loop"
              value={config.loopMode}
              options={[
                { value: 'none', label: 'Nenhum — Para ao terminar' },
                { value: 'single', label: 'Vídeo Único — Repete o atual' },
                { value: 'playlist', label: 'Fila Completa — Repete tudo' },
              ]}
              onChange={(v) => update('loopMode', v as any)}
            />
            <Slider
              label="Velocidade"
              value={config.playbackRate}
              min={0.25}
              max={4}
              step={0.25}
              unit="×"
              onChange={(v) => update('playbackRate', v)}
            />
            <Toggle
              label="Preservar tom (pitch) na velocidade"
              value={config.preservePitch}
              onChange={(v) => update('preservePitch', v)}
            />

            <div className="pt-2 border-t border-zinc-800/60 space-y-2">
              <Select
                label="Transição entre vídeos"
                value={config.transition}
                options={[
                  { value: 'cut', label: 'Corte seco' },
                  { value: 'fade', label: 'Fade simples' },
                  { value: 'dissolve', label: 'Dissolver cruzado' },
                  { value: 'black', label: 'Fade to Black' },
                ]}
                onChange={(v) => update('transition', v as any)}
              />
              <Slider
                label="Duração da transição"
                value={config.transitionDurationMs}
                min={0}
                max={3000}
                step={100}
                unit="ms"
                onChange={(v) => update('transitionDurationMs', v)}
              />
            </div>
          </div>
        )}

        {/* ═══════ 7. OVERLAYS ═══════ */}
        <SectionHeader id="overlays" icon={<Layers className="w-3.5 h-3.5" />} title="Overlays e Guias" />
        {openSections.has('overlays') && (
          <div className="px-3 pb-3 space-y-3">
            <Toggle
              label="Safe Area (área segura)"
              value={config.showSafeArea}
              onChange={(v) => update('showSafeArea', v)}
            />
            <Toggle
              label="Grade de Terços"
              value={config.showGrid}
              onChange={(v) => update('showGrid', v)}
            />
            <Toggle
              label="Timecode"
              value={config.showTimecode}
              onChange={(v) => update('showTimecode', v)}
            />
            <Toggle
              label="Nome do Vídeo"
              value={config.showTitle}
              onChange={(v) => update('showTitle', v)}
            />
            <p className="text-[10px] text-zinc-500 leading-relaxed pt-1">
              💡 Overlays são apenas guias visuais. Desative-os antes de subir para o OBS para evitar capturar no stream.
            </p>
          </div>
        )}

        {/* ═══════ 8. OBS CHEAT SHEET ═══════ */}
        <SectionHeader id="obs" icon={<Zap className="w-3.5 h-3.5" />} title="Cola para o OBS" />
        {openSections.has('obs') && (
          <div className="px-3 pb-3 space-y-2">
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-blue-500/5 border border-blue-500/20">
              <Info className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
              <p className="text-[10px] text-blue-200/80 leading-relaxed">
                Estas configurações não são aplicadas pelo navegador — você precisa colar manualmente no OBS Studio.
                São os valores ideais para o seu preset atual.
              </p>
            </div>

            <pre className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-[10px] font-mono text-zinc-300 whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
              {obsCheatSheet}
            </pre>

            <button
              onClick={handleCopyObs}
              className="cursor-pointer w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Copiado para a área de transferência
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copiar recomendações para o OBS
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Footer com reset */}
      <div className="px-3 py-2 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-between text-[10px] text-zinc-500">
        <span className="font-mono">
          {config.outputWidth}×{config.outputHeight} • {config.frameRate}fps
        </span>
        <button
          onClick={() =>
            onChange({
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
            })
          }
          className="cursor-pointer text-zinc-500 hover:text-red-400 transition-colors"
        >
          Resetar tudo
        </button>
      </div>
    </div>
  );
};
