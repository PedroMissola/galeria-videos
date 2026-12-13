import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Monitor,
  Maximize2,
  Volume2,
  VolumeX,
  Play,
  Layers,
  RotateCcw,
  Sparkles,
  Zap,
  Sliders,
  Eye,
  Grid,
  Clock,
  Type,
  Shield,
  Palette,
  Check,
  Radio,
} from 'lucide-react';
import {
  type StudioVideoConfig,
  type StudioPreset,
  DEFAULT_STUDIO_CONFIG,
  ASPECT_PRESET_DIMENSIONS,
} from '../../services/studioConfig';

interface StudioSettingsPanelProps {
  config: StudioVideoConfig;
  liveConfig?: StudioVideoConfig;
  onChange: (config: StudioVideoConfig) => void;
  onApplyPreset?: (preset: StudioPreset) => void;
  onReset?: () => void;
  onApplyToLive?: () => void;
  onDiscardPreview?: () => void;
  hasPendingChanges?: boolean;
  pendingChangesList?: string[];
  autoApplyToLive?: boolean;
  onToggleAutoApply?: (val: boolean) => void;
}

type SectionId = 'saida' | 'enquadramento' | 'audio' | 'reproducao' | 'overlays';

export const StudioSettingsPanel: React.FC<StudioSettingsPanelProps> = ({
  config,
  liveConfig,
  onChange,
  onReset,
  onApplyToLive,
  onDiscardPreview,
  hasPendingChanges = false,
  pendingChangesList = [],
  autoApplyToLive = false,
  onToggleAutoApply,
}) => {
  const [openSections, setOpenSections] = useState<Set<SectionId>>(
    new Set(['saida', 'enquadramento', 'overlays']),
  );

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

  const handleResetAll = () => {
    if (onReset) {
      onReset();
    } else {
      onChange({ ...DEFAULT_STUDIO_CONFIG });
    }
  };

  const SectionHeader: React.FC<{
    id: SectionId;
    icon: React.ReactNode;
    title: string;
    subtitle?: string;
    badge?: string;
  }> = ({ id, icon, title, subtitle, badge }) => {
    const isOpen = openSections.has(id);
    return (
      <button
        onClick={() => toggleSection(id)}
        className="cursor-pointer w-full flex items-center justify-between px-3 py-2.5 hover:bg-zinc-800/40 transition-colors rounded-xl text-left border border-transparent hover:border-zinc-800"
      >
        <div className="flex items-center gap-2.5">
          <span className="text-zinc-400">{isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</span>
          <span className="p-1 rounded-lg bg-zinc-800/60">{icon}</span>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-zinc-200">{title}</span>
              {badge && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  {badge}
                </span>
              )}
            </div>
            {subtitle && <p className="text-[10px] text-zinc-500">{subtitle}</p>}
          </div>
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
    quickAction?: { label: string; onClick: () => void };
  }> = ({ label, value, min, max, step = 1, unit = '', onChange: onSliderChange, quickAction }) => (
    <div className="space-y-1.5 bg-zinc-950/40 p-2.5 rounded-xl border border-zinc-800/60">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-zinc-300">{label}</label>
        <div className="flex items-center gap-2">
          {quickAction && (
            <button
              type="button"
              onClick={quickAction.onClick}
              className="cursor-pointer text-[10px] text-zinc-500 hover:text-emerald-400 transition-colors px-1 py-0.5 rounded hover:bg-zinc-800"
            >
              {quickAction.label}
            </button>
          )}
          <span className="text-[11px] font-mono font-medium text-emerald-400 bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-500/20">
            {value}{unit}
          </span>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onSliderChange(Number(e.target.value))}
        className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-500"
      />
    </div>
  );

  const Toggle: React.FC<{
    icon?: React.ReactNode;
    label: string;
    description?: string;
    value: boolean;
    onChange: (v: boolean) => void;
  }> = ({ icon, label, description, value, onChange: onToggleChange }) => (
    <div className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-950/40 border border-zinc-800/60 hover:border-zinc-700/80 transition-colors">
      <div className="flex items-start gap-2.5 mr-2">
        {icon && <span className="text-zinc-400 mt-0.5">{icon}</span>}
        <div>
          <span className="text-[11px] font-medium text-zinc-200 block">{label}</span>
          {description && <p className="text-[10px] text-zinc-500 leading-tight mt-0.5">{description}</p>}
        </div>
      </div>
      <button
        type="button"
        onClick={() => onToggleChange(!value)}
        className={`cursor-pointer relative w-9 h-5 rounded-full shrink-0 transition-colors ${
          value ? 'bg-emerald-600' : 'bg-zinc-700'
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

  return (
    <div className="bg-zinc-900/90 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 border-b border-zinc-800 bg-zinc-950/70 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Sliders className="w-3.5 h-3.5" />
          </div>
          <div>
            <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-2">
              Ajustes de Vídeo
              {hasPendingChanges ? (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping" />
                  Preview
                </span>
              ) : (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Ao Vivo
                </span>
              )}
            </h3>
            <p className="text-[10px] text-zinc-400">
              {hasPendingChanges
                ? 'Modificações ativas no Preview (aguardando aprovação)'
                : 'Preview instantâneo sincronizado com o OBS'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleResetAll}
          className="cursor-pointer text-[11px] text-zinc-400 hover:text-red-400 flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-zinc-800/80 transition-colors"
          title="Resetar todos os ajustes para os padrões de fábrica"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Resetar</span>
        </button>
      </div>

      {/* ⚡ BROADCAST APPROVAL BAR (PREVIEW -> AO VIVO OBS) */}
      <div
        className={`p-3 border-b transition-colors ${
          hasPendingChanges
            ? 'bg-amber-950/40 border-amber-500/40'
            : 'bg-zinc-950/50 border-zinc-800/80'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                hasPendingChanges ? 'bg-amber-400 animate-ping' : 'bg-emerald-400'
              }`}
            />
            <span className="text-xs font-semibold text-zinc-100">
              {hasPendingChanges ? 'Ajustes no Preview' : 'Ao Vivo Sincronizado'}
            </span>
            {hasPendingChanges && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                {pendingChangesList.length} alteraç{pendingChangesList.length === 1 ? 'ão' : 'ões'}
              </span>
            )}
          </div>

          {onToggleAutoApply && (
            <label className="flex items-center gap-1.5 text-[10px] text-zinc-400 cursor-pointer select-none hover:text-zinc-200">
              <input
                type="checkbox"
                checked={autoApplyToLive}
                onChange={(e) => onToggleAutoApply(e.target.checked)}
                className="rounded accent-emerald-500 cursor-pointer"
              />
              <span>Modo direto</span>
            </label>
          )}
        </div>

        {hasPendingChanges ? (
          <div className="space-y-2">
            <p className="text-[11px] text-amber-200/90 leading-tight">
              Ajustes visíveis no <strong>Preview</strong>. Clique no botão abaixo para aplicar no <strong>Ao Vivo (OBS)</strong>:
            </p>
            {pendingChangesList.length > 0 && (
              <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto py-0.5">
                {pendingChangesList.map((ch, idx) => (
                  <span
                    key={idx}
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-zinc-900/90 text-amber-300 border border-amber-500/30"
                  >
                    {ch}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onApplyToLive}
                className="cursor-pointer flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-[0.98] text-white text-xs font-bold shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 transition-all animate-pulse"
              >
                <Zap className="w-4 h-4 fill-current" />
                <span>Aplicar no Ao Vivo</span>
              </button>

              {onDiscardPreview && (
                <button
                  type="button"
                  onClick={onDiscardPreview}
                  className="cursor-pointer py-2 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium border border-zinc-700 transition-colors"
                  title="Reverter ajustes do preview para a versão ativa no ar"
                >
                  Descartar
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span className="flex items-center gap-1.5 text-emerald-400">
              <Check className="w-3.5 h-3.5" />
              <span>Transmissão e Preview em sincronia</span>
            </span>
            <span className="font-mono text-[10px] text-zinc-500">{config.aspectPreset}</span>
          </div>
        )}
      </div>

      <div className="p-2 space-y-1.5 max-h-[calc(100vh-270px)] overflow-y-auto">
        {/* ══════════════════════════════════════════
            1. SAÍDA (PROPORÇÃO E MODO DE LATÊNCIA)
           ══════════════════════════════════════════ */}
        <div className="border border-zinc-800/80 rounded-xl overflow-hidden bg-zinc-950/20">
          <SectionHeader
            id="saida"
            icon={<Monitor className="w-3.5 h-3.5 text-emerald-400" />}
            title="Saída"
            subtitle="Proporção da tela e modo de latência"
            badge={config.aspectPreset}
          />
          {openSections.has('saida') && (
            <div className="px-3 pb-3 space-y-3 pt-1">
              {/* Proporção */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-zinc-300">Proporção da Tela</label>
                  <span className="text-[10px] font-mono text-zinc-500">
                    {config.outputWidth}×{config.outputHeight} px
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {Object.entries(ASPECT_PRESET_DIMENSIONS).map(([key, item]) => {
                    const isSelected = config.aspectPreset === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          onChange({
                            ...config,
                            aspectPreset: key as any,
                            outputWidth: item.width,
                            outputHeight: item.height,
                          });
                        }}
                        className={`cursor-pointer p-2 rounded-xl text-left border transition-all ${
                          isSelected
                            ? 'bg-emerald-950/40 border-emerald-500 text-white shadow-sm'
                            : 'bg-zinc-900/60 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-0.5">
                          <span className="text-xs font-semibold">{key}</span>
                          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                        </div>
                        <p className="text-[10px] text-zinc-400 truncate">{item.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Modo de Latência */}
              <div className="space-y-1.5 pt-1">
                <label className="text-[11px] font-semibold text-zinc-300">Modo de Latência</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'realtime', label: 'Realtime', desc: 'Menor latência', icon: '⚡' },
                    { id: 'balanced', label: 'Balanceado', desc: 'Recomendado', icon: '⚖️' },
                    { id: 'quality', label: 'Qualidade', desc: 'Buffer suave', icon: '💎' },
                  ].map((mode) => {
                    const isSelected = config.latencyMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => update('latencyMode', mode.id as any)}
                        className={`cursor-pointer p-2 rounded-xl text-center border transition-all ${
                          isSelected
                            ? 'bg-emerald-950/40 border-emerald-500 text-emerald-200'
                            : 'bg-zinc-900/60 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                        }`}
                      >
                        <span className="text-sm block mb-0.5">{mode.icon}</span>
                        <span className="text-[11px] font-semibold block">{mode.label}</span>
                        <span className="text-[9px] text-zinc-500 block truncate">{mode.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ══════════════════════════════════════════
            2. ENQUADRAMENTO (PREENCHIMENTO, ALINHAMENTO,
               MARGEM, ZOOM E OFFSETS)
           ══════════════════════════════════════════ */}
        <div className="border border-zinc-800/80 rounded-xl overflow-hidden bg-zinc-950/20">
          <SectionHeader
            id="enquadramento"
            icon={<Maximize2 className="w-3.5 h-3.5 text-blue-400" />}
            title="Enquadramento"
            subtitle="Preenchimento, alinhamento, zoom e offsets"
            badge={`${config.fillMode} • ${config.zoom}×`}
          />
          {openSections.has('enquadramento') && (
            <div className="px-3 pb-3 space-y-3 pt-1">
              {/* Preenchimento (Fill Mode) */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-zinc-300">Modo de Preenchimento</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'contain', label: 'Contain (Ajustar)', desc: 'Cabe inteiro sem cortar' },
                    { id: 'cover', label: 'Cover (Preencher)', desc: 'Corta bordas sem distorcer' },
                    { id: 'fill', label: 'Fill (Esticar)', desc: 'Preenche toda a tela' },
                    { id: 'none', label: 'Original', desc: 'Resolução nativa 1:1' },
                  ].map((fill) => {
                    const isSelected = config.fillMode === fill.id;
                    return (
                      <button
                        key={fill.id}
                        type="button"
                        onClick={() => update('fillMode', fill.id as any)}
                        className={`cursor-pointer p-2 rounded-xl text-left border transition-all ${
                          isSelected
                            ? 'bg-blue-950/40 border-blue-500 text-blue-200 shadow-sm'
                            : 'bg-zinc-900/60 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <span className="text-[11px] font-semibold block">{fill.label}</span>
                        <span className="text-[9px] text-zinc-500 block">{fill.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Alinhamento Horizontal e Vertical */}
              <div className="space-y-2 pt-1">
                <label className="text-[11px] font-semibold text-zinc-300">Alinhamento da Posição</label>
                <div className="grid grid-cols-2 gap-2">
                  {/* Horizontal */}
                  <div>
                    <span className="text-[10px] text-zinc-400 mb-1 block">Horizontal</span>
                    <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800">
                      {[
                        { id: 'left', label: 'Esq' },
                        { id: 'center', label: 'Centro' },
                        { id: 'right', label: 'Dir' },
                      ].map((align) => (
                        <button
                          key={align.id}
                          type="button"
                          onClick={() => update('alignX', align.id as any)}
                          className={`cursor-pointer py-1 text-[10px] font-semibold rounded-lg transition-colors ${
                            config.alignX === align.id
                              ? 'bg-blue-600 text-white'
                              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
                          }`}
                        >
                          {align.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Vertical */}
                  <div>
                    <span className="text-[10px] text-zinc-400 mb-1 block">Vertical</span>
                    <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800">
                      {[
                        { id: 'top', label: 'Topo' },
                        { id: 'center', label: 'Centro' },
                        { id: 'bottom', label: 'Base' },
                      ].map((align) => (
                        <button
                          key={align.id}
                          type="button"
                          onClick={() => update('alignY', align.id as any)}
                          className={`cursor-pointer py-1 text-[10px] font-semibold rounded-lg transition-colors ${
                            config.alignY === align.id
                              ? 'bg-blue-600 text-white'
                              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
                          }`}
                        >
                          {align.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Margem (Padding) */}
              <Slider
                label="Margem de Borda (Padding)"
                value={config.padding}
                min={0}
                max={100}
                unit="px"
                onChange={(v) => update('padding', v)}
                quickAction={{ label: 'Zerar', onClick: () => update('padding', 0) }}
              />

              {/* Zoom */}
              <Slider
                label="Zoom do Vídeo"
                value={config.zoom}
                min={0.5}
                max={3.0}
                step={0.05}
                unit="×"
                onChange={(v) => update('zoom', Number(v.toFixed(2)))}
                quickAction={{ label: 'Reset (1.0×)', onClick: () => update('zoom', 1) }}
              />

              {/* Offsets (X e Y) */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-zinc-300">Deslocamento (Offsets)</label>
                  {(config.offsetX !== 0 || config.offsetY !== 0) && (
                    <button
                      type="button"
                      onClick={() => onChange({ ...config, offsetX: 0, offsetY: 0 })}
                      className="cursor-pointer text-[10px] text-zinc-400 hover:text-blue-400 transition-colors"
                    >
                      Centralizar (0, 0)
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Slider
                    label="Offset X"
                    value={config.offsetX}
                    min={-400}
                    max={400}
                    unit="px"
                    onChange={(v) => update('offsetX', v)}
                  />
                  <Slider
                    label="Offset Y"
                    value={config.offsetY}
                    min={-400}
                    max={400}
                    unit="px"
                    onChange={(v) => update('offsetY', v)}
                  />
                </div>
              </div>

              {/* Cor de Fundo (Letterbox) */}
              <div className="p-2.5 rounded-xl bg-zinc-950/40 border border-zinc-800/60 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Palette className="w-3.5 h-3.5 text-zinc-400" />
                  <div>
                    <span className="text-[11px] font-medium text-zinc-300 block">Cor de Fundo (Letterbox)</span>
                    <span className="text-[9px] text-zinc-500">Bordas quando houver margem ou contain</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={config.backgroundColor || '#000000'}
                    onChange={(e) => update('backgroundColor', e.target.value)}
                    className="cursor-pointer w-7 h-7 rounded border border-zinc-700 bg-transparent p-0"
                  />
                  <span className="text-[10px] font-mono text-zinc-400">
                    {config.backgroundColor || '#000000'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ══════════════════════════════════════════
            3. ÁUDIO (MUDO E VOLUME)
           ══════════════════════════════════════════ */}
        <div className="border border-zinc-800/80 rounded-xl overflow-hidden bg-zinc-950/20">
          <SectionHeader
            id="audio"
            icon={config.isMuted ? <VolumeX className="w-3.5 h-3.5 text-amber-400" /> : <Volume2 className="w-3.5 h-3.5 text-purple-400" />}
            title="Áudio"
            subtitle="Controle de volume e mudo"
            badge={config.isMuted ? 'Mudo' : `${Math.round(config.volume * 100)}%`}
          />
          {openSections.has('audio') && (
            <div className="px-3 pb-3 space-y-3 pt-1">
              <Toggle
                icon={config.isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
                label="Silenciar Áudio (Mudo)"
                description="Desativa a saída de áudio para o ar e no monitor"
                value={config.isMuted}
                onChange={(v) => update('isMuted', v)}
              />

              <div className="space-y-1.5">
                <Slider
                  label="Volume Master"
                  value={Math.round(config.volume * 100)}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => update('volume', v / 100)}
                />
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {[
                    { label: '0%', val: 0 },
                    { label: '25%', val: 0.25 },
                    { label: '50%', val: 0.5 },
                    { label: '100%', val: 1.0 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => update('volume', preset.val)}
                      className={`cursor-pointer py-1 text-[10px] font-semibold rounded-lg border transition-colors ${
                        Math.round(config.volume * 100) === Math.round(preset.val * 100)
                          ? 'bg-purple-950/50 border-purple-500 text-purple-300'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ══════════════════════════════════════════
            4. REPRODUÇÃO (MODO DE LOOP, VELOCIDADE,
               PRESERVAR TOM E TRANSIÇÃO)
           ══════════════════════════════════════════ */}
        <div className="border border-zinc-800/80 rounded-xl overflow-hidden bg-zinc-950/20">
          <SectionHeader
            id="reproducao"
            icon={<Play className="w-3.5 h-3.5 text-amber-400" />}
            title="Reprodução"
            subtitle="Loop, velocidade e transições"
            badge={`${config.playbackRate}× • ${config.loopMode}`}
          />
          {openSections.has('reproducao') && (
            <div className="px-3 pb-3 space-y-3 pt-1">
              {/* Modo de Loop */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-zinc-300">Modo de Repetição (Loop)</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'single', label: 'Repetir Vídeo', desc: 'Loop contínuo' },
                    { id: 'playlist', label: 'Fila Inteira', desc: 'Toca todos e repete' },
                    { id: 'none', label: 'Tocar Uma Vez', desc: 'Pausa no final' },
                  ].map((mode) => {
                    const isSelected = config.loopMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => update('loopMode', mode.id as any)}
                        className={`cursor-pointer p-2 rounded-xl text-center border transition-all ${
                          isSelected
                            ? 'bg-amber-950/40 border-amber-500 text-amber-200 shadow-sm'
                            : 'bg-zinc-900/60 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                        }`}
                      >
                        <span className="text-[11px] font-semibold block">{mode.label}</span>
                        <span className="text-[9px] text-zinc-500 block truncate">{mode.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Velocidade de Reprodução */}
              <div className="space-y-1.5">
                <Slider
                  label="Velocidade de Reprodução"
                  value={config.playbackRate}
                  min={0.25}
                  max={2.0}
                  step={0.05}
                  unit="×"
                  onChange={(v) => update('playbackRate', Number(v.toFixed(2)))}
                  quickAction={{ label: '1.0× (Normal)', onClick: () => update('playbackRate', 1) }}
                />
                <div className="grid grid-cols-5 gap-1">
                  {[0.5, 0.75, 1.0, 1.25, 1.5].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => update('playbackRate', rate)}
                      className={`cursor-pointer py-1 text-[10px] font-semibold rounded-lg border transition-colors ${
                        config.playbackRate === rate
                          ? 'bg-amber-950/40 border-amber-500 text-amber-300'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>
              </div>

              {/* Preservar Tom (Pitch) */}
              <Toggle
                label="Preservar Tom (Pitch) do Áudio"
                description="Mantém o timbre natural da voz/música mesmo acelerando ou desacelerando"
                value={config.preservePitch}
                onChange={(v) => update('preservePitch', v)}
              />

              {/* Transições */}
              <div className="space-y-2 pt-1 border-t border-zinc-800/80">
                <label className="text-[11px] font-semibold text-zinc-300 block">Transição entre Vídeos</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'fade', label: 'Fade Suave', desc: 'Esmaecimento' },
                    { id: 'cut', label: 'Corte Seco', desc: 'Instantâneo (0ms)' },
                    { id: 'dissolve', label: 'Dissolução', desc: 'Cruzamento gradual' },
                    { id: 'black', label: 'Fade to Black', desc: 'Passagem pelo preto' },
                  ].map((tr) => {
                    const isSelected = config.transition === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => update('transition', tr.id as any)}
                        className={`cursor-pointer p-2 rounded-xl text-left border transition-all ${
                          isSelected
                            ? 'bg-amber-950/40 border-amber-500 text-amber-200 shadow-sm'
                            : 'bg-zinc-900/60 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <span className="text-[11px] font-semibold block">{tr.label}</span>
                        <span className="text-[9px] text-zinc-500 block">{tr.desc}</span>
                      </button>
                    );
                  })}
                </div>

                <Slider
                  label="Duração da Transição"
                  value={config.transitionDurationMs}
                  min={0}
                  max={3000}
                  step={100}
                  unit="ms"
                  onChange={(v) => update('transitionDurationMs', v)}
                  quickAction={{ label: '1.0s', onClick: () => update('transitionDurationMs', 1000) }}
                />
              </div>
            </div>
          )}
        </div>

        {/* ══════════════════════════════════════════
            5. OVERLAYS E GUIAS
           ══════════════════════════════════════════ */}
        <div className="border border-zinc-800/80 rounded-xl overflow-hidden bg-zinc-950/20">
          <SectionHeader
            id="overlays"
            icon={<Layers className="w-3.5 h-3.5 text-cyan-400" />}
            title="Overlays e Guias"
            subtitle="Safe area, terços, timecode e títulos"
            badge={
              [config.showSafeArea, config.showGrid, config.showTimecode, config.showTitle].filter(Boolean)
                .length + ' ativas'
            }
          />
          {openSections.has('overlays') && (
            <div className="px-3 pb-3 space-y-2 pt-1">
              <Toggle
                icon={<Shield className="w-4 h-4 text-cyan-400" />}
                label="Safe Area (Área Segura)"
                description="Action Safe (93%) e Title Safe (90%) com retículo central"
                value={config.showSafeArea}
                onChange={(v) => update('showSafeArea', v)}
              />

              <Toggle
                icon={<Grid className="w-4 h-4 text-cyan-400" />}
                label="Grade de Terços"
                description="Linhas 3×3 de composição para alinhamento de texto e câmera"
                value={config.showGrid}
                onChange={(v) => update('showGrid', v)}
              />

              <Toggle
                icon={<Clock className="w-4 h-4 text-cyan-400" />}
                label="Timecode no Vídeo"
                description="Exibe cronômetro com tempo decorrido e duração total"
                value={config.showTimecode}
                onChange={(v) => update('showTimecode', v)}
              />

              <Toggle
                icon={<Type className="w-4 h-4 text-cyan-400" />}
                label="Nome / Título do Vídeo"
                description="Exibe tarja com o nome do vídeo atual"
                value={config.showTitle}
                onChange={(v) => update('showTitle', v)}
              />

              <div className="p-2.5 rounded-xl bg-cyan-950/20 border border-cyan-500/20 flex items-start gap-2 mt-2">
                <Eye className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                <p className="text-[10px] text-cyan-300/80 leading-relaxed">
                  As guias e overlays são refletidos em tempo real no monitor de preview acima.
                  Desative-os antes de capturar no OBS se preferir uma transmissão limpa.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sticky Action Footer when pending */}
      {hasPendingChanges && onApplyToLive && (
        <div className="p-2.5 border-t border-amber-500/30 bg-amber-950/60 flex items-center gap-2">
          <button
            type="button"
            onClick={onApplyToLive}
            className="cursor-pointer w-full py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-[0.98] text-white text-xs font-bold shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition-all"
          >
            <Zap className="w-3.5 h-3.5 fill-current" />
            <span>Aprovar & Transmitir para o Ao Vivo</span>
          </button>
        </div>
      )}

      {/* Footer */}
      <div className="px-3 py-2 border-t border-zinc-800 bg-zinc-950/70 flex items-center justify-between text-[10px] text-zinc-500">
        <span className="font-mono text-zinc-400">
          {config.aspectPreset} • {config.outputWidth}×{config.outputHeight} • {config.latencyMode}
        </span>
        <button
          type="button"
          onClick={handleResetAll}
          className="cursor-pointer text-zinc-500 hover:text-red-400 transition-colors"
        >
          Resetar tudo
        </button>
      </div>
    </div>
  );
};
