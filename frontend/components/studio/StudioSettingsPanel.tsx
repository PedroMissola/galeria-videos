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
  Zap,
  Grid,
  Clock,
  Type,
  Shield,
  Palette,
  Check,
} from 'lucide-react';
import {
  type StudioVideoConfig,
  DEFAULT_STUDIO_CONFIG,
  ASPECT_PRESET_DIMENSIONS,
} from '../../services/studioConfig';

interface StudioSettingsPanelProps {
  config: StudioVideoConfig;
  liveConfig?: StudioVideoConfig;
  onChange: (config: StudioVideoConfig) => void;
  onReset?: () => void;
  onApplyToLive?: () => void;
  onDiscardPreview?: () => void;
  hasPendingChanges?: boolean;
  pendingChangesList?: string[];
  autoApplyToLive?: boolean;
  onToggleAutoApply?: (val: boolean) => void;
}

type SectionId = 'saida' | 'enquadramento' | 'audio' | 'reproducao' | 'overlays';

const SectionHeader: React.FC<{
  id: SectionId;
  icon: React.ReactNode;
  title: string;
  badge?: string;
  isOpen: boolean;
  onToggle: (id: SectionId) => void;
}> = ({ id, icon, title, badge, isOpen, onToggle }) => (
  <button
    type="button"
    onClick={() => onToggle(id)}
    className="cursor-pointer w-full flex items-center justify-between px-3 py-2.5 hover:bg-neutral-900 transition-colors text-left"
  >
    <div className="flex items-center gap-2">
      <span className="text-neutral-500">
        {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </span>
      <span className="text-neutral-400">{icon}</span>
      <span className="text-xs font-medium text-neutral-200">{title}</span>
    </div>
    {badge && <span className="text-[10px] font-mono text-neutral-500">{badge}</span>}
  </button>
);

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
  <div className="space-y-1.5 bg-black p-2.5 rounded-lg border border-neutral-900">
    <div className="flex items-center justify-between">
      <label className="text-[11px] text-neutral-300">{label}</label>
      <div className="flex items-center gap-2">
        {quickAction && (
          <button
            type="button"
            onClick={quickAction.onClick}
            className="cursor-pointer text-[10px] text-neutral-500 hover:text-white transition-colors"
          >
            {quickAction.label}
          </button>
        )}
        <span className="text-[11px] font-mono text-neutral-200">
          {value}
          {unit}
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
      className="w-full h-1.5 bg-neutral-800 rounded-lg appearance-none cursor-pointer accent-white"
    />
  </div>
);

const Toggle: React.FC<{
  icon?: React.ReactNode;
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}> = ({ icon, label, value, onChange: onToggleChange }) => (
  <div className="flex items-center justify-between p-2.5 rounded-lg bg-black border border-neutral-900">
    <div className="flex items-center gap-2 mr-2">
      {icon && <span className="text-neutral-400">{icon}</span>}
      <span className="text-[11px] text-neutral-200">{label}</span>
    </div>
    <button
      type="button"
      onClick={() => onToggleChange(!value)}
      className={`cursor-pointer relative w-8 h-4.5 rounded-full shrink-0 transition-colors ${
        value ? 'bg-white' : 'bg-neutral-800'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full transition-transform ${
          value ? 'translate-x-3.5 bg-black' : 'bg-neutral-400'
        }`}
      />
    </button>
  </div>
);

export const StudioSettingsPanel: React.FC<StudioSettingsPanelProps> = ({
  config,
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

  return (
    <div className="bg-neutral-950 border border-neutral-900 rounded-xl overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-neutral-900 flex items-center justify-between">
        <span className="text-xs font-medium text-neutral-200">Ajustes de Vídeo</span>
        <button
          type="button"
          onClick={handleResetAll}
          className="cursor-pointer text-[11px] text-neutral-500 hover:text-white flex items-center gap-1 transition-colors"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Resetar</span>
        </button>
      </div>

      {/* Broadcast Approval Bar */}
      <div className="p-3 border-b border-neutral-900 bg-black/50 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                hasPendingChanges ? 'bg-neutral-300 animate-ping' : 'bg-white'
              }`}
            />
            <span className="text-xs font-medium text-neutral-200">
              {hasPendingChanges
                ? `${pendingChangesList.length} ajuste(s) pendente(s)`
                : 'Sincronizado'}
            </span>
          </div>

          {onToggleAutoApply && (
            <label className="flex items-center gap-1.5 text-[11px] text-neutral-400 cursor-pointer select-none hover:text-white">
              <input
                type="checkbox"
                checked={autoApplyToLive}
                onChange={(e) => onToggleAutoApply(e.target.checked)}
                className="rounded accent-white cursor-pointer"
              />
              <span>Modo direto</span>
            </label>
          )}
        </div>

        {hasPendingChanges && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onApplyToLive}
              className="cursor-pointer flex-1 py-1.5 px-3 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span>Aplicar no OBS</span>
            </button>

            {onDiscardPreview && (
              <button
                type="button"
                onClick={onDiscardPreview}
                className="cursor-pointer py-1.5 px-3 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 text-xs border border-neutral-800 transition-colors"
              >
                Descartar
              </button>
            )}
          </div>
        )}
      </div>

      <div className="p-2 space-y-1.5 max-h-[calc(100vh-300px)] overflow-y-auto scrollbar-thin">
        {/* 1. Saída */}
        <div className="border border-neutral-900 rounded-lg overflow-hidden bg-neutral-950">
          <SectionHeader
            id="saida"
            icon={<Monitor className="w-3.5 h-3.5" />}
            title="Saída"
            badge={config.aspectPreset}
            isOpen={openSections.has('saida')}
            onToggle={toggleSection}
          />
          {openSections.has('saida') && (
            <div className="px-3 pb-3 space-y-3 pt-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] text-neutral-400">Proporção</label>
                  <span className="text-[10px] font-mono text-neutral-500">
                    {config.outputWidth}×{config.outputHeight}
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
                        className={`cursor-pointer p-2 rounded-lg text-left border transition-colors ${
                          isSelected
                            ? 'bg-white text-black border-white'
                            : 'bg-black border-neutral-900 text-neutral-300 hover:border-neutral-700'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium">{key}</span>
                          {isSelected && <Check className="w-3 h-3" />}
                        </div>
                        <p
                          className={`text-[10px] truncate ${
                            isSelected ? 'text-neutral-600' : 'text-neutral-500'
                          }`}
                        >
                          {item.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-neutral-400">Latência</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'realtime', label: 'Realtime' },
                    { id: 'balanced', label: 'Balanceado' },
                    { id: 'quality', label: 'Qualidade' },
                  ].map((mode) => {
                    const isSelected = config.latencyMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => update('latencyMode', mode.id as any)}
                        className={`cursor-pointer py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                          isSelected
                            ? 'bg-white text-black border-white'
                            : 'bg-black border-neutral-900 text-neutral-400 hover:text-white hover:border-neutral-700'
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 2. Enquadramento */}
        <div className="border border-neutral-900 rounded-lg overflow-hidden bg-neutral-950">
          <SectionHeader
            id="enquadramento"
            icon={<Maximize2 className="w-3.5 h-3.5" />}
            title="Enquadramento"
            badge={`${config.fillMode} · ${config.zoom}×`}
            isOpen={openSections.has('enquadramento')}
            onToggle={toggleSection}
          />
          {openSections.has('enquadramento') && (
            <div className="px-3 pb-3 space-y-3 pt-1">
              <div className="space-y-1.5">
                <label className="text-[11px] text-neutral-400">Preenchimento</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'contain', label: 'Contain' },
                    { id: 'cover', label: 'Cover' },
                    { id: 'fill', label: 'Fill' },
                    { id: 'none', label: 'Original' },
                  ].map((fill) => {
                    const isSelected = config.fillMode === fill.id;
                    return (
                      <button
                        key={fill.id}
                        type="button"
                        onClick={() => update('fillMode', fill.id as any)}
                        className={`cursor-pointer py-1.5 px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                          isSelected
                            ? 'bg-white text-black border-white'
                            : 'bg-black border-neutral-900 text-neutral-300 hover:border-neutral-700'
                        }`}
                      >
                        {fill.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[10px] text-neutral-500 mb-1 block">Horizontal</span>
                  <div className="grid grid-cols-3 gap-1 bg-black p-1 rounded-lg border border-neutral-900">
                    {[
                      { id: 'left', label: 'Esq' },
                      { id: 'center', label: 'Centro' },
                      { id: 'right', label: 'Dir' },
                    ].map((align) => (
                      <button
                        key={align.id}
                        type="button"
                        onClick={() => update('alignX', align.id as any)}
                        className={`cursor-pointer py-1 text-[10px] font-medium rounded transition-colors ${
                          config.alignX === align.id
                            ? 'bg-white text-black'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {align.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="text-[10px] text-neutral-500 mb-1 block">Vertical</span>
                  <div className="grid grid-cols-3 gap-1 bg-black p-1 rounded-lg border border-neutral-900">
                    {[
                      { id: 'top', label: 'Topo' },
                      { id: 'center', label: 'Centro' },
                      { id: 'bottom', label: 'Base' },
                    ].map((align) => (
                      <button
                        key={align.id}
                        type="button"
                        onClick={() => update('alignY', align.id as any)}
                        className={`cursor-pointer py-1 text-[10px] font-medium rounded transition-colors ${
                          config.alignY === align.id
                            ? 'bg-white text-black'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {align.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <Slider
                label="Margem"
                value={config.padding}
                min={0}
                max={100}
                unit="px"
                onChange={(v) => update('padding', v)}
                quickAction={{ label: 'Zerar', onClick: () => update('padding', 0) }}
              />

              <Slider
                label="Zoom"
                value={config.zoom}
                min={0.5}
                max={3.0}
                step={0.05}
                unit="×"
                onChange={(v) => update('zoom', Number(v.toFixed(2)))}
                quickAction={{ label: '1.0×', onClick: () => update('zoom', 1) }}
              />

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

              <div className="p-2.5 rounded-lg bg-black border border-neutral-900 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Palette className="w-3.5 h-3.5 text-neutral-400" />
                  <span className="text-[11px] text-neutral-300">Cor de fundo</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={config.backgroundColor || '#000000'}
                    onChange={(e) => update('backgroundColor', e.target.value)}
                    className="cursor-pointer w-6 h-6 rounded border border-neutral-800 bg-transparent p-0"
                  />
                  <span className="text-[10px] font-mono text-neutral-400">
                    {config.backgroundColor || '#000000'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 3. Áudio */}
        <div className="border border-neutral-900 rounded-lg overflow-hidden bg-neutral-950">
          <SectionHeader
            id="audio"
            icon={config.isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            title="Áudio"
            badge={config.isMuted ? 'Mudo' : `${Math.round(config.volume * 100)}%`}
            isOpen={openSections.has('audio')}
            onToggle={toggleSection}
          />
          {openSections.has('audio') && (
            <div className="px-3 pb-3 space-y-2.5 pt-1">
              <Toggle
                icon={config.isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                label="Silenciar áudio"
                value={config.isMuted}
                onChange={(v) => update('isMuted', v)}
              />

              <Slider
                label="Volume"
                value={Math.round(config.volume * 100)}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => update('volume', v / 100)}
              />

              <div className="grid grid-cols-4 gap-1.5">
                {[0, 0.25, 0.5, 1.0].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => update('volume', val)}
                    className={`cursor-pointer py-1 text-[10px] font-medium rounded-lg border transition-colors ${
                      Math.round(config.volume * 100) === Math.round(val * 100)
                        ? 'bg-white text-black border-white'
                        : 'bg-black border-neutral-900 text-neutral-400 hover:text-white'
                    }`}
                  >
                    {Math.round(val * 100)}%
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 4. Reprodução */}
        <div className="border border-neutral-900 rounded-lg overflow-hidden bg-neutral-950">
          <SectionHeader
            id="reproducao"
            icon={<Play className="w-3.5 h-3.5" />}
            title="Reprodução"
            badge={`${config.playbackRate}× · ${config.loopMode}`}
            isOpen={openSections.has('reproducao')}
            onToggle={toggleSection}
          />
          {openSections.has('reproducao') && (
            <div className="px-3 pb-3 space-y-3 pt-1">
              <div className="space-y-1.5">
                <label className="text-[11px] text-neutral-400">Repetição</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'single', label: 'Vídeo' },
                    { id: 'playlist', label: 'Fila' },
                    { id: 'none', label: 'Uma vez' },
                  ].map((mode) => {
                    const isSelected = config.loopMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => update('loopMode', mode.id as any)}
                        className={`cursor-pointer py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                          isSelected
                            ? 'bg-white text-black border-white'
                            : 'bg-black border-neutral-900 text-neutral-400 hover:text-white'
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Slider
                label="Velocidade"
                value={config.playbackRate}
                min={0.25}
                max={2.0}
                step={0.05}
                unit="×"
                onChange={(v) => update('playbackRate', Number(v.toFixed(2)))}
                quickAction={{ label: '1.0×', onClick: () => update('playbackRate', 1) }}
              />

              <Toggle
                label="Preservar tom (Pitch)"
                value={config.preservePitch}
                onChange={(v) => update('preservePitch', v)}
              />

              <div className="space-y-1.5">
                <label className="text-[11px] text-neutral-400">Transição</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'fade', label: 'Fade' },
                    { id: 'cut', label: 'Corte seco' },
                    { id: 'dissolve', label: 'Dissolução' },
                    { id: 'black', label: 'Fade to Black' },
                  ].map((tr) => {
                    const isSelected = config.transition === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => update('transition', tr.id as any)}
                        className={`cursor-pointer py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                          isSelected
                            ? 'bg-white text-black border-white'
                            : 'bg-black border-neutral-900 text-neutral-300 hover:border-neutral-700'
                        }`}
                      >
                        {tr.label}
                      </button>
                    );
                  })}
                </div>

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
        </div>

        {/* 5. Overlays e Guias */}
        <div className="border border-neutral-900 rounded-lg overflow-hidden bg-neutral-950">
          <SectionHeader
            id="overlays"
            icon={<Layers className="w-3.5 h-3.5" />}
            title="Overlays"
            badge={`${[config.showSafeArea, config.showGrid, config.showTimecode, config.showTitle].filter(Boolean).length} ativo(s)`}
            isOpen={openSections.has('overlays')}
            onToggle={toggleSection}
          />
          {openSections.has('overlays') && (
            <div className="px-3 pb-3 space-y-2 pt-1">
              <Toggle
                icon={<Shield className="w-3.5 h-3.5" />}
                label="Safe Area"
                value={config.showSafeArea}
                onChange={(v) => update('showSafeArea', v)}
              />
              <Toggle
                icon={<Grid className="w-3.5 h-3.5" />}
                label="Grade de terços"
                value={config.showGrid}
                onChange={(v) => update('showGrid', v)}
              />
              <Toggle
                icon={<Clock className="w-3.5 h-3.5" />}
                label="Timecode"
                value={config.showTimecode}
                onChange={(v) => update('showTimecode', v)}
              />
              <Toggle
                icon={<Type className="w-3.5 h-3.5" />}
                label="Título do vídeo"
                value={config.showTitle}
                onChange={(v) => update('showTitle', v)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
