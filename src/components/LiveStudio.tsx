import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { DriveVideo } from '../types';
import type { VideoGroup } from '../services/tags';
import { api } from '../services/api';
import { getAccessToken } from '../services/auth';
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  ExternalLink,
  Copy,
  Check,
  Radio,
  Tv,
  Layers,
  Sparkles,
  Clock,
  HardDrive,
  Trash2,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  Plus,
  Monitor,
  Flame,
  ArrowLeft,
  Sliders,
  Settings,
  RotateCcw,
  Zap,
  AlertTriangle,
  KeyRound,
} from 'lucide-react';
import { StudioSettingsPanel } from './StudioSettingsPanel';
import {
  type StudioVideoConfig,
  type StudioPreset,
  loadStudioConfig,
  saveStudioConfig,
  configToCssFilter,
  configToObjectFit,
  formatTimecode,
  DEFAULT_STUDIO_CONFIG,
  areConfigsEqual,
  getChangedConfigKeys,
} from '../services/studioConfig';

// Polyfill safeguard: strip obsolete powerPreference from WebGPU/WebGL adapter requests
if (typeof window !== 'undefined') {
  try {
    const navAny = navigator as any;
    if (navAny?.gpu && typeof navAny.gpu.requestAdapter === 'function') {
      const origGpuAdapter = navAny.gpu.requestAdapter.bind(navAny.gpu);
      navAny.gpu.requestAdapter = function (options?: any) {
        if (options && typeof options === 'object' && 'powerPreference' in options) {
          const { powerPreference, ...safeOptions } = options;
          return origGpuAdapter(safeOptions).catch(() => null);
        }
        return origGpuAdapter(options).catch(() => null);
      };
    }
  } catch {}
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

export class PreviewErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.warn('[PreviewErrorBoundary] Exceção capturada:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full min-h-[300px] flex flex-col items-center justify-center p-6 bg-zinc-950 border border-amber-600/50 rounded-2xl text-center gap-3 select-none">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center text-lg">
            ⚠️
          </div>
          <h4 className="text-sm font-semibold text-zinc-100">
            Seu navegador não suporta reprodução de vídeo por hardware
          </h4>
          <p className="text-xs text-zinc-400 max-w-md leading-relaxed">
            A aceleração gráfica ou os adaptadores WebGL estão indisponíveis no momento.
            O preview de vídeo continuará sendo executado em modo básico de compatibilidade de software.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="cursor-pointer px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition-colors"
          >
            Tentar Restaurar Visualização
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface LiveStudioProps {
  playlist: DriveVideo[];
  onUpdatePlaylist: (newPlaylist: DriveVideo[]) => void;
  groups: VideoGroup[];
  allVideos: DriveVideo[];
  favorites: Set<string>;
  accessToken: string | null;
  onConnectToken?: () => Promise<any>;
  onBackToGallery: () => void;
}

export const LiveStudio: React.FC<LiveStudioProps> = ({
  playlist,
  onUpdatePlaylist,
  groups,
  allVideos,
  favorites,
  accessToken,
  onConnectToken,
  onBackToGallery,
}) => {
  const [liveChannel, setLiveChannel] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [volume, setVolume] = useState(1);
  const [playbackMode, setPlaybackMode] = useState<'loop-single' | 'loop-playlist' | 'sequential'>('loop-single');
  const [copiedLink, setCopiedLink] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [lastSyncTs, setLastSyncTs] = useState<number>(Date.now());
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [liveSyncError, setLiveSyncError] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  // Configurações do Live (Program/Ao Vivo) transmitidas para o OBS
  const [liveConfig, setLiveConfig] = useState<StudioVideoConfig>(() => loadStudioConfig());
  // Configurações do Preview (Staging/Ajustes) editadas no painel
  const [previewConfig, setPreviewConfig] = useState<StudioVideoConfig>(() => loadStudioConfig());
  // Modo direto (aplica sem aprovação) ou modo estúdio (aprovação explícita via botão)
  const [autoApplyToLive, setAutoApplyToLive] = useState(false);
  const [justAppliedToLive, setJustAppliedToLive] = useState(false);

  const hasPendingChanges = !areConfigsEqual(previewConfig, liveConfig);
  const pendingChangesList = getChangedConfigKeys(previewConfig, liveConfig);
  const [activeRightTab, setActiveRightTab] = useState<'queue' | 'settings'>('queue');

  const currentVideo = playlist[currentIndex] || null;

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const [previewTime, setPreviewTime] = useState(0);
  const [previewDuration, setPreviewDuration] = useState(0);
  const [videoPreviewError, setVideoPreviewError] = useState(false);
  const [hardwareVideoError, setHardwareVideoError] = useState<string | null>(null);

  // Probe WebGL / Hardware Adapter availability gracefully without obsolete powerPreference
  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const testCanvas = document.createElement('canvas');
      // Pass clean options without powerPreference to prevent violations
      const gl =
        testCanvas.getContext('webgl', { preserveDrawingBuffer: false }) ||
        testCanvas.getContext('experimental-webgl');

      if (!gl) {
        setHardwareVideoError(
          'Seu navegador não suporta reprodução de vídeo por hardware ou aceleração gráfica. O preview será executado em modo de compatibilidade.',
        );
      }
    } catch (err: any) {
      const msg = String(err?.message || err);
      if (msg.includes('No available adapters') || msg.includes('adapter')) {
        setHardwareVideoError(
          'Seu navegador não suporta reprodução de vídeo por hardware (No available adapters). O sistema continuará em modo de compatibilidade.',
        );
      } else {
        setHardwareVideoError(
          'Seu navegador não suporta aceleração gráfica por hardware. Executando em modo de compatibilidade.',
        );
      }
    }
  }, []);

  // Sync preview video element with playback and previewConfig changes
  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v) return;

    v.muted = previewConfig.isMuted;
    v.volume = Math.max(0, Math.min(1, previewConfig.volume));
    v.loop = previewConfig.loopMode === 'single';
    if (previewConfig.playbackRate > 0) {
      v.playbackRate = previewConfig.playbackRate;
    }
    if ('preservesPitch' in v) {
      (v as any).preservesPitch = previewConfig.preservePitch;
    }

    if (isPlaying) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [
    isPlaying,
    previewConfig.isMuted,
    previewConfig.volume,
    previewConfig.loopMode,
    previewConfig.playbackRate,
    previewConfig.preservePitch,
  ]);

  // When active video changes, reset error state and time
  useEffect(() => {
    setVideoPreviewError(false);
    setPreviewTime(0);
  }, [currentVideo?.id]);

  // Initialize or fetch user's live channel
  useEffect(() => {
    let cancelled = false;
    const initChannel = async () => {
      const saved = localStorage.getItem('live_obs_channel');
      if (saved) {
        setLiveChannel(saved);
      }
      try {
        const ch = await api.getLiveChannel();
        if (!cancelled && ch) {
          setLiveChannel(ch);
          localStorage.setItem('live_obs_channel', ch);
        }
      } catch (err) {
        console.warn('Erro ao obter canal live:', err);
      }
    };
    initChannel();
    return () => {
      cancelled = true;
    };
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Persist approved studio config automatically
  useEffect(() => {
    saveStudioConfig(liveConfig);
  }, [liveConfig]);

  // Push state to backend
  const pushState = useCallback(
    async (override?: {
      videoId?: string | null;
      isPlaying?: boolean;
      isMuted?: boolean;
      volume?: number;
      isLooping?: boolean;
      videoConfig?: StudioVideoConfig;
    }) => {
      if (!liveChannel) return;

      // Do not attempt to push state if not authenticated with Google Drive
      const currentToken = accessToken || getAccessToken();
      if (!currentToken) {
        return;
      }

      const vidId = override?.videoId !== undefined ? override.videoId : currentVideo?.id ?? null;
      const playing = override?.isPlaying !== undefined ? override.isPlaying : isPlaying;
      const muted = override?.isMuted !== undefined ? override.isMuted : isMuted;
      const vol = override?.volume !== undefined ? override.volume : volume;
      const looping =
        override?.isLooping !== undefined
          ? override.isLooping
          : playbackMode === 'loop-single';
      const cfg = override?.videoConfig !== undefined ? override.videoConfig : liveConfig;

      try {
        await api.pushLiveState(liveChannel, {
          videoId: vidId,
          currentTime: 0,
          isPlaying: playing,
          isMuted: muted,
          volume: vol,
          isLooping: looping,
          videoConfig: cfg,
        });
        setLastSyncTs(Date.now());
        if (liveSyncError) setLiveSyncError(null);
      } catch (err: any) {
        const isAuthErr =
          err?.message?.includes('Sessão expirada') ||
          err?.message?.includes('não conectada') ||
          err?.message?.includes('401');
        if (isAuthErr) {
          setLiveSyncError('Sessão do Google Drive expirada. Sincronização ao vivo pausada.');
        } else {
          console.warn('Erro ao enviar estado live:', err);
        }
      }
    },
    [liveChannel, accessToken, currentVideo?.id, isPlaying, isMuted, volume, playbackMode, liveConfig, liveSyncError],
  );

  // Apply preview adjustments to live broadcast
  const handleApplyToLive = useCallback(() => {
    setLiveConfig(previewConfig);
    saveStudioConfig(previewConfig);
    pushState({
      videoConfig: previewConfig,
      isMuted: previewConfig.isMuted,
      volume: previewConfig.volume,
      isLooping: previewConfig.loopMode === 'single',
    });
    setJustAppliedToLive(true);
    setTimeout(() => setJustAppliedToLive(false), 2000);
    showToast('✓ Ajustes aplicados e transmitidos com sucesso para o Ao Vivo no OBS!');
  }, [previewConfig, pushState]);

  // Discard preview changes and revert to current live config
  const handleDiscardPreviewChanges = useCallback(() => {
    setPreviewConfig(liveConfig);
    setIsMuted(liveConfig.isMuted);
    setVolume(liveConfig.volume);
    showToast('Ajustes do preview descartados. Retornado à versão ativa no Ao Vivo.');
  }, [liveConfig]);

  // Periodic heartbeat push every 3 seconds while studio is open AND authenticated
  useEffect(() => {
    if (!liveChannel) return;
    const currentToken = accessToken || getAccessToken();
    if (!currentToken) return;

    pushState();
    const timer = setInterval(() => {
      const activeToken = getAccessToken();
      if (activeToken) {
        pushState();
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [liveChannel, accessToken, pushState]);

  // Automatically sync and restore preview when token is renewed
  useEffect(() => {
    if (accessToken && liveChannel) {
      setLiveSyncError(null);
      setVideoPreviewError(false);
      pushState();
    }
  }, [accessToken, liveChannel, pushState]);

  // Handle Play/Pause
  const togglePlayPause = () => {
    const nextPlaying = !isPlaying;
    setIsPlaying(nextPlaying);
    pushState({ isPlaying: nextPlaying });
  };

  // Advance video
  const playNext = useCallback(() => {
    if (playlist.length === 0) return;
    let nextIndex = currentIndex + 1;
    if (nextIndex >= playlist.length) {
      if (playbackMode === 'loop-playlist') {
        nextIndex = 0;
      } else {
        setIsPlaying(false);
        pushState({ isPlaying: false });
        return;
      }
    }
    setCurrentIndex(nextIndex);
    const nextVideo = playlist[nextIndex];
    pushState({ videoId: nextVideo?.id ?? null, isPlaying: true });
    setIsPlaying(true);
  }, [playlist, currentIndex, playbackMode, pushState]);

  const playPrevious = () => {
    if (playlist.length === 0) return;
    const prevIndex = currentIndex - 1 < 0 ? playlist.length - 1 : currentIndex - 1;
    setCurrentIndex(prevIndex);
    const prevVideo = playlist[prevIndex];
    pushState({ videoId: prevVideo?.id ?? null, isPlaying: true });
    setIsPlaying(true);
  };

  const handleSelectVideo = (index: number) => {
    setCurrentIndex(index);
    const selected = playlist[index];
    pushState({ videoId: selected?.id ?? null, isPlaying: true });
    setIsPlaying(true);
  };

  const handleRemoveFromPlaylist = (index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = playlist.filter((_, i) => i !== index);
    onUpdatePlaylist(updated);
    if (index === currentIndex) {
      const nextIndex = Math.min(currentIndex, Math.max(0, updated.length - 1));
      setCurrentIndex(nextIndex);
      pushState({ videoId: updated[nextIndex]?.id ?? null });
    } else if (index < currentIndex) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const movePlaylistItem = (index: number, direction: 'up' | 'down', e: React.MouseEvent) => {
    e.stopPropagation();
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= playlist.length) return;

    const copy = [...playlist];
    const [item] = copy.splice(index, 1);
    copy.splice(targetIndex, 0, item);
    onUpdatePlaylist(copy);

    if (index === currentIndex) {
      setCurrentIndex(targetIndex);
    } else if (targetIndex === currentIndex) {
      setCurrentIndex(index);
    }
  };

  const handleCopyObsLink = () => {
    if (!liveChannel) return;
    const url = `${window.location.origin}/live/${liveChannel}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    showToast('Link do OBS copiado para a área de transferência!');
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleRegenerateChannel = async () => {
    if (!confirm('Deseja gerar um novo link de transmissão? O link antigo no OBS deixará de funcionar.')) {
      return;
    }
    setIsRegenerating(true);
    try {
      const ch = await api.createLiveChannel();
      setLiveChannel(ch);
      localStorage.setItem('live_obs_channel', ch);
      showToast('Novo link gerado com sucesso!');
      pushState();
    } catch (err) {
      showToast('Erro ao regenerar canal.');
    } finally {
      setIsRegenerating(false);
    }
  };

  const obsLink = liveChannel ? `${window.location.origin}/live/${liveChannel}` : '';

  return (
    <div className="flex-1 flex flex-col max-w-7xl w-full mx-auto p-4 md:p-6 gap-6 selection:bg-emerald-600 selection:text-white">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-18 right-6 z-50 bg-emerald-950 border border-emerald-600 text-emerald-200 px-4 py-2.5 rounded-xl shadow-2xl text-xs font-medium animate-in slide-in-from-top-3 flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Session Expired / Token Missing Warning Banner */}
      {(!accessToken || liveSyncError) && (
        <div className="bg-amber-950/80 border border-amber-500/50 rounded-2xl p-4 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-200 text-xs animate-in slide-in-from-top-2 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/30">
              <AlertTriangle className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <p className="font-semibold text-amber-100 text-sm">
                Sessão do Google Drive expirada ou desconectada
              </p>
              <p className="text-amber-300/80 text-[11px] mt-0.5">
                {liveSyncError || 'A transmissão de mídia no OBS e os comandos em tempo real exigem uma sessão ativa.'}
              </p>
            </div>
          </div>
          {onConnectToken && (
            <button
              onClick={async () => {
                if (isReconnecting) return;
                setIsReconnecting(true);
                try {
                  await onConnectToken();
                  setLiveSyncError(null);
                  setVideoPreviewError(false);
                  showToast('Sessão renovada com sucesso!');
                } catch {
                  showToast('Falha ao reconectar. Tente novamente.');
                } finally {
                  setIsReconnecting(false);
                }
              }}
              disabled={isReconnecting}
              className="cursor-pointer shrink-0 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs transition-colors flex items-center gap-2 shadow-md shadow-amber-500/20 disabled:opacity-60"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{isReconnecting ? 'Reconectando...' : 'Reconectar Google Drive'}</span>
            </button>
          )}
        </div>
      )}

      {/* Top Banner: OBS Live Connection Bar */}
      <div className="bg-gradient-to-r from-zinc-900 via-zinc-900 to-emerald-950/30 border border-emerald-500/30 rounded-2xl p-4 md:p-5 shadow-xl flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-500/20 shrink-0">
            <Radio className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-zinc-100 tracking-tight">
                Estúdio de Transmissão OBS Live
              </h2>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono font-medium border border-emerald-500/30 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                AO VIVO
              </span>
              {hasPendingChanges && (
                <button
                  onClick={handleApplyToLive}
                  className="cursor-pointer text-[11px] px-2.5 py-1 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-bold border border-amber-500/40 flex items-center gap-1.5 shadow-md shadow-amber-500/20 transition-all animate-pulse"
                  title="Aplicar alterações do preview no canal do OBS"
                >
                  <Zap className="w-3 h-3 fill-current" />
                  <span>Aprovar Ajustes</span>
                </button>
              )}
            </div>
            <p className="text-xs text-zinc-400">
              Cole o link único como <strong className="text-zinc-200">Browser Source</strong> no OBS para transmissão em tempo real.
            </p>
          </div>
        </div>

        {/* Action Controls for OBS Link */}
        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
          {liveChannel && (
            <div className="flex items-center gap-2 bg-black/60 border border-zinc-800 rounded-xl px-3 py-1.5 text-xs font-mono text-zinc-300 max-w-full sm:max-w-md truncate">
              <span className="text-zinc-500 select-none">URL:</span>
              <span className="truncate">{obsLink}</span>
            </div>
          )}

          <button
            onClick={handleCopyObsLink}
            disabled={!liveChannel}
            className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white text-xs font-semibold shadow-lg shadow-emerald-600/20 transition-all"
          >
            {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copiedLink ? 'Copiado!' : 'Copiar Link para o OBS'}</span>
          </button>

          {liveChannel && (
            <a
              href={`/live/${liveChannel}`}
              target="_blank"
              rel="noopener noreferrer"
              title="Abrir página de transmissão no navegador para testar"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium border border-zinc-700 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Visualizar</span>
            </a>
          )}

          <button
            onClick={handleRegenerateChannel}
            disabled={isRegenerating}
            title="Gerar um novo código para revogar links antigos"
            className="cursor-pointer p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white border border-zinc-700 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={onBackToGallery}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Voltar à Galeria</span>
          </button>
        </div>
      </div>

      {/* Main Studio Grid: Left Player & Right Playlist Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Master Live Monitor & Playback Controls */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          {/* Preview Monitor Header / Status Bar */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
                <Monitor className="w-4 h-4 text-emerald-400" />
                <span>Preview</span>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700">
                {previewConfig.aspectPreset} ({previewConfig.outputWidth}×{previewConfig.outputHeight})
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                <span>{previewConfig.latencyMode === 'realtime' ? '⚡' : previewConfig.latencyMode === 'balanced' ? '⚖️' : '💎'}</span>
                <span>{previewConfig.latencyMode}</span>
              </span>
              <span className="text-[10px] text-zinc-400 font-mono hidden md:inline">
                {previewConfig.fillMode}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {hasPendingChanges ? (
                <>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1 animate-pulse">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    <span>{pendingChangesList.length} ajuste{pendingChangesList.length === 1 ? '' : 's'} pendente{pendingChangesList.length === 1 ? '' : 's'}</span>
                  </span>
                  <button
                    onClick={handleApplyToLive}
                    className="cursor-pointer px-3 py-1 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-emerald-600/30 transition-all active:scale-[0.98] animate-pulse"
                    title="Aprovar os ajustes de vídeo do preview e transmitir para o OBS"
                  >
                    <Zap className="w-3.5 h-3.5 fill-current" />
                    <span>Aplicar no Ao Vivo</span>
                  </button>
                  <button
                    onClick={handleDiscardPreviewChanges}
                    className="cursor-pointer text-[10px] text-zinc-400 hover:text-red-400 px-2 py-1 rounded-lg hover:bg-zinc-800 transition-colors"
                    title="Descartar mudanças no Preview e voltar ao que está no ar"
                  >
                    Descartar
                  </button>
                </>
              ) : (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 flex items-center gap-1">
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span>Ao Vivo Sincronizado</span>
                </span>
              )}

              {(previewConfig.zoom !== 1 || previewConfig.offsetX !== 0 || previewConfig.offsetY !== 0 || previewConfig.padding !== 0) && (
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...previewConfig, zoom: 1, offsetX: 0, offsetY: 0, padding: 0 };
                    setPreviewConfig(next);
                    if (autoApplyToLive) {
                      setLiveConfig(next);
                      saveStudioConfig(next);
                      pushState({ videoConfig: next });
                    }
                    showToast('Enquadramento redefinido para 100%');
                  }}
                  className="cursor-pointer text-[10px] text-zinc-400 hover:text-emerald-400 flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-900 border border-zinc-800 transition-colors shrink-0"
                  title="Resetar zoom, margem e deslocamentos do enquadramento"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset ({previewConfig.zoom}×)</span>
                </button>
              )}
            </div>
          </div>

          {/* Hardware acceleration / WebGL warning banner if unavailable */}
          {hardwareVideoError && (
            <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2.5 shadow-sm">
              <span className="text-sm mt-0.5">⚠️</span>
              <div>
                <p className="font-semibold text-amber-100">Aviso de Renderização por Hardware</p>
                <p className="text-[11px] text-amber-200/90 mt-0.5">{hardwareVideoError}</p>
              </div>
            </div>
          )}

          {/* Master Video Preview Container (Aspect Ratio Dinâmico com Formatação 9:16, 1:1, 4:3) */}
          <div className="w-full flex items-center justify-center min-h-[340px] max-h-[500px] p-2 bg-zinc-950/80 rounded-2xl border border-zinc-800/80 shadow-inner">
            <PreviewErrorBoundary>
              <div
                className="relative border border-zinc-800 rounded-xl overflow-hidden shadow-2xl flex items-center justify-center transition-all select-none"
                style={{
                  aspectRatio: `${previewConfig.outputWidth} / ${previewConfig.outputHeight}`,
                  maxHeight: '460px',
                  maxWidth: '100%',
                  width: `min(100%, calc(460px * ${previewConfig.outputWidth} / ${previewConfig.outputHeight}))`,
                  backgroundColor: previewConfig.backgroundColor || '#000000',
                }}
              >
            {currentVideo ? (
              <div className="relative w-full h-full overflow-hidden flex items-center justify-center">
                {!videoPreviewError && liveChannel ? (
                  <video
                    ref={previewVideoRef}
                    key={currentVideo.id}
                    src={`/api/live/${encodeURIComponent(liveChannel)}/media?v=${currentVideo.id}`}
                    poster={currentVideo.thumbnailLink}
                    playsInline
                    muted={previewConfig.isMuted}
                    style={{
                      objectFit: previewConfig.fillMode,
                      objectPosition: `${previewConfig.alignX === 'left' ? '0%' : previewConfig.alignX === 'right' ? '100%' : '50%'} ${
                        previewConfig.alignY === 'top' ? '0%' : previewConfig.alignY === 'bottom' ? '100%' : '50%'
                      }`,
                      filter: configToCssFilter(previewConfig),
                      imageRendering: previewConfig.imageRendering,
                      transform: `scale(${previewConfig.zoom}) translate(${previewConfig.offsetX}px, ${previewConfig.offsetY}px)`,
                      transformOrigin: 'center center',
                      width: '100%',
                      height: '100%',
                      padding: previewConfig.padding > 0 ? `${previewConfig.padding}px` : undefined,
                      transition: 'transform 0.1s ease-out, object-position 0.1s ease-out, filter 0.1s ease-out',
                    }}
                    className="w-full h-full select-none"
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      setPreviewTime(v.currentTime);
                      if (v.duration && !isNaN(v.duration)) {
                        setPreviewDuration(v.duration);
                      }
                    }}
                    onEnded={() => {
                      if (previewConfig.loopMode === 'playlist') {
                        playNext();
                      } else if (previewConfig.loopMode === 'none') {
                        setIsPlaying(false);
                        pushState({ isPlaying: false });
                      }
                    }}
                    onError={() => {
                      setVideoPreviewError(true);
                    }}
                  />
                ) : (
                  <div className="relative w-full h-full overflow-hidden flex items-center justify-center">
                    {currentVideo.thumbnailLink ? (
                      <img
                        src={currentVideo.thumbnailLink}
                        alt={currentVideo.name}
                        style={{
                          objectFit: previewConfig.fillMode,
                          objectPosition: `${previewConfig.alignX === 'left' ? '0%' : previewConfig.alignX === 'right' ? '100%' : '50%'} ${
                            previewConfig.alignY === 'top' ? '0%' : previewConfig.alignY === 'bottom' ? '100%' : '50%'
                          }`,
                          filter: configToCssFilter(previewConfig),
                          imageRendering: previewConfig.imageRendering,
                          transform: `scale(${previewConfig.zoom}) translate(${previewConfig.offsetX}px, ${previewConfig.offsetY}px)`,
                          transformOrigin: 'center center',
                          width: '100%',
                          height: '100%',
                          padding: previewConfig.padding > 0 ? `${previewConfig.padding}px` : undefined,
                        }}
                        className="w-full h-full select-none pointer-events-none"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600 font-mono text-xs">
                        Carregando stream de vídeo...
                      </div>
                    )}
                    {videoPreviewError && (
                      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] flex flex-col items-center justify-center p-4 text-center z-20">
                        <p className="text-xs font-semibold text-zinc-200 mb-1">Preview em Modo Representativo</p>
                        <p className="text-[10px] text-zinc-400 max-w-xs mb-3">
                          Frame estático exibindo os mesmos ajustes de proporção, enquadramento e overlays.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setVideoPreviewError(false);
                            if (previewVideoRef.current && liveChannel) {
                              previewVideoRef.current.src = `/api/live/${encodeURIComponent(liveChannel)}/media?v=${currentVideo.id}&retry=${Date.now()}`;
                              previewVideoRef.current.load();
                            }
                          }}
                          className="cursor-pointer px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-lg"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Reconectar Streaming</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* ═══════ OVERLAYS & GUIAS EM TEMPO REAL NO PREVIEW ═══════ */}

                {/* 1. Safe Area (Action Safe 93% + Title Safe 90% com Mira) */}
                {previewConfig.showSafeArea && (
                  <div className="absolute inset-0 pointer-events-none z-30 flex items-center justify-center">
                    {/* Action Safe (93%) */}
                    <div className="w-[93%] h-[93%] border border-cyan-400/60 border-dashed absolute flex items-center justify-center">
                      <span className="absolute top-1 left-2 text-[9px] font-mono text-cyan-300 uppercase bg-black/75 px-1 py-0.5 rounded shadow">
                        Action Safe (93%)
                      </span>
                    </div>
                    {/* Title Safe (90%) */}
                    <div className="w-[90%] h-[90%] border border-yellow-400/70 border-dashed absolute flex items-center justify-center">
                      <span className="absolute top-1 left-2 text-[9px] font-mono text-yellow-300 uppercase bg-black/75 px-1 py-0.5 rounded shadow">
                        Title Safe (90%)
                      </span>
                      {/* Mira central */}
                      <div className="w-5 h-0.5 bg-yellow-400/80 absolute" />
                      <div className="h-5 w-0.5 bg-yellow-400/80 absolute" />
                    </div>
                  </div>
                )}

                {/* 2. Grade de Terços (Rule of Thirds) */}
                {previewConfig.showGrid && (
                  <div className="absolute inset-0 pointer-events-none z-30 grid grid-cols-3 grid-rows-3">
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div />
                  </div>
                )}

                {/* 3. Timecode Overlay */}
                {previewConfig.showTimecode && (
                  <div className="absolute bottom-3 right-3 z-40 pointer-events-none bg-black/85 backdrop-blur-md px-2.5 py-1 rounded-lg border border-white/20 text-[11px] font-mono text-white shadow-xl flex items-center gap-1.5">
                    <Clock className="w-3 h-3 text-cyan-400" />
                    <span>{formatTimecode(previewTime)} / {formatTimecode(previewDuration)}</span>
                  </div>
                )}

                {/* 4. Nome / Título do Vídeo Overlay */}
                {previewConfig.showTitle && (
                  <div className="absolute top-3 right-3 z-40 pointer-events-none bg-black/80 backdrop-blur-md px-3 py-1.5 rounded-xl border border-white/20 text-xs font-medium text-white shadow-xl max-w-xs truncate flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    <span className="truncate">{currentVideo.name}</span>
                  </div>
                )}

                {/* 5. Live Indicator Corner */}
                <div className="absolute top-3 left-3 z-40 pointer-events-none flex items-center gap-2 bg-black/80 backdrop-blur-md px-2.5 py-1 rounded-lg border border-white/10 text-xs text-white">
                  <span className={`w-2 h-2 rounded-full ${hasPendingChanges ? 'bg-amber-400 animate-ping' : isPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400'}`} />
                  <span className="font-semibold text-[11px] tracking-wide">
                    {hasPendingChanges ? 'PREVIEW (NÃO TRANSMITIDO)' : isPlaying ? 'AO VIVO / NO AR' : 'PREVIEW EM PAUSA'}
                  </span>
                  <span className="text-[10px] text-zinc-400 font-mono border-l border-zinc-700 pl-1.5">{previewConfig.aspectPreset}</span>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center text-center p-6 text-zinc-500 gap-3">
                <Tv className="w-12 h-12 text-zinc-700" />
                <p className="text-sm font-medium text-zinc-400">Nenhum vídeo em reprodução</p>
                <p className="text-xs text-zinc-600 max-w-xs">
                  Adicione vídeos à fila na lista ao lado ou na galeria para iniciar a transmissão e testar os ajustes no preview.
                </p>
              </div>
            )}
              </div>
            </PreviewErrorBoundary>
          </div>

          {/* Master Playout Controls */}
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-4 flex flex-col gap-3 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-zinc-100 truncate">
                  {currentVideo ? currentVideo.name : 'Nenhum vídeo ativo'}
                </h3>
                <p className="text-[11px] text-zinc-400">
                  {currentVideo ? `${currentVideo.resolutionLabel} • ${currentVideo.sizeFormatted} • ${currentVideo.folderName}` : 'Selecione um item da fila'}
                </p>
              </div>

              {/* Status Indicator */}
              <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>Sync OBS: {Math.max(1, Math.round((Date.now() - lastSyncTs) / 1000))}s atrás</span>
              </div>
            </div>

            {/* Controls Bar */}
            <div className="flex items-center justify-between pt-2 border-t border-zinc-800/80 gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <button
                  onClick={playPrevious}
                  disabled={playlist.length <= 1}
                  className="cursor-pointer p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 disabled:opacity-40 transition-colors"
                  title="Vídeo anterior"
                >
                  <SkipBack className="w-4 h-4" />
                </button>

                <button
                  onClick={togglePlayPause}
                  disabled={!currentVideo}
                  className="cursor-pointer px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs flex items-center gap-1.5 shadow-md shadow-emerald-600/20 disabled:opacity-40 transition-all"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-4 h-4" />
                      <span>Pausar</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>Transmitir</span>
                    </>
                  )}
                </button>

                <button
                  onClick={playNext}
                  disabled={playlist.length <= 1}
                  className="cursor-pointer p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 disabled:opacity-40 transition-colors"
                  title="Próximo vídeo"
                >
                  <SkipForward className="w-4 h-4" />
                </button>

                {/* Loop Mode Switcher */}
                <button
                  onClick={() => {
                    const nextMode =
                      playbackMode === 'loop-single'
                        ? 'loop-playlist'
                        : playbackMode === 'loop-playlist'
                        ? 'sequential'
                        : 'loop-single';
                    setPlaybackMode(nextMode);
                    pushState({ isLooping: nextMode === 'loop-single' });
                  }}
                  className={`cursor-pointer px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    playbackMode === 'loop-single'
                      ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                      : playbackMode === 'loop-playlist'
                      ? 'bg-purple-600/20 border-purple-500/40 text-purple-300'
                      : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                  }`}
                  title="Modo de repetição"
                >
                  {playbackMode === 'loop-single' ? (
                    <>
                      <Repeat1 className="w-3.5 h-3.5" />
                      <span>Loop Vídeo</span>
                    </>
                  ) : playbackMode === 'loop-playlist' ? (
                    <>
                      <Repeat className="w-3.5 h-3.5" />
                      <span>Loop Fila</span>
                    </>
                  ) : (
                    <span>Sequencial</span>
                  )}
                </button>

                {hasPendingChanges && (
                  <button
                    onClick={handleApplyToLive}
                    className="cursor-pointer px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-600/30 transition-all active:scale-[0.98] animate-pulse"
                    title="Aprovar os ajustes de vídeo do preview e enviar ao vivo para o OBS"
                  >
                    <Zap className="w-3.5 h-3.5 fill-current" />
                    <span>Aplicar no Ao Vivo ({pendingChangesList.length})</span>
                  </button>
                )}
              </div>

              {/* Audio Controls */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const nextMuted = !isMuted;
                    setIsMuted(nextMuted);
                    pushState({ isMuted: nextMuted });
                  }}
                  className={`cursor-pointer p-2 rounded-xl border transition-colors ${
                    isMuted
                      ? 'bg-zinc-800 border-zinc-700 text-zinc-400'
                      : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                  }`}
                  title={isMuted ? 'Áudio mudo no OBS' : 'Áudio ativo no OBS'}
                >
                  {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>

                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setVolume(val);
                    pushState({ volume: val });
                  }}
                  className="w-20 accent-emerald-500 cursor-pointer"
                  title={`Volume: ${Math.round(volume * 100)}%`}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Playlist Queue Management OR Video Settings Panel */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          {/* Column Switcher Tabs */}
          <div className="flex items-center justify-between gap-2 bg-zinc-900/80 border border-zinc-800 rounded-2xl p-1.5 backdrop-blur-sm">
            <div className="flex items-center gap-1.5 flex-1">
              <button
                onClick={() => setActiveRightTab('queue')}
                className={`cursor-pointer flex-1 py-1.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
                  activeRightTab === 'queue'
                    ? 'bg-zinc-800 text-white shadow-md shadow-black/40 border border-zinc-700'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/40'
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-emerald-400" />
                <span>Fila ({playlist.length})</span>
              </button>

              <button
                onClick={() => setActiveRightTab('settings')}
                className={`cursor-pointer flex-1 py-1.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all relative ${
                  activeRightTab === 'settings'
                    ? 'bg-blue-600/30 text-blue-200 shadow-md shadow-blue-900/20 border border-blue-500/40'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/40'
                }`}
              >
                <Sliders className="w-3.5 h-3.5 text-blue-400" />
                <span>Ajustes de Vídeo</span>
                {hasPendingChanges && (
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                )}
              </button>
            </div>
          </div>

          {activeRightTab === 'settings' ? (
            <StudioSettingsPanel
              config={previewConfig}
              liveConfig={liveConfig}
              hasPendingChanges={hasPendingChanges}
              pendingChangesList={pendingChangesList}
              autoApplyToLive={autoApplyToLive}
              onToggleAutoApply={setAutoApplyToLive}
              onApplyToLive={handleApplyToLive}
              onDiscardPreview={handleDiscardPreviewChanges}
              onChange={(next) => {
                setPreviewConfig(next);
                setIsMuted(next.isMuted);
                setVolume(next.volume);
                setPlaybackMode(
                  next.loopMode === 'single'
                    ? 'loop-single'
                    : next.loopMode === 'playlist'
                    ? 'loop-playlist'
                    : 'sequential',
                );
                if (autoApplyToLive) {
                  setLiveConfig(next);
                  saveStudioConfig(next);
                  pushState({
                    videoConfig: next,
                    isMuted: next.isMuted,
                    volume: next.volume,
                    isLooping: next.loopMode === 'single',
                  });
                }
              }}
              onReset={() => {
                setPreviewConfig(DEFAULT_STUDIO_CONFIG);
                if (autoApplyToLive) {
                  setLiveConfig(DEFAULT_STUDIO_CONFIG);
                  saveStudioConfig(DEFAULT_STUDIO_CONFIG);
                  setIsMuted(DEFAULT_STUDIO_CONFIG.isMuted);
                  setVolume(DEFAULT_STUDIO_CONFIG.volume);
                  setPlaybackMode('loop-single');
                  pushState({
                    videoConfig: DEFAULT_STUDIO_CONFIG,
                    isMuted: DEFAULT_STUDIO_CONFIG.isMuted,
                    volume: DEFAULT_STUDIO_CONFIG.volume,
                    isLooping: true,
                  });
                  showToast('Ajustes restaurados para o padrão Full HD 16:9 no Ao Vivo');
                } else {
                  showToast('Ajustes restaurados no Preview. Clique em "Aplicar no Ao Vivo" para transmitir.');
                }
              }}
            />
          ) : (
            <div className="flex flex-col gap-4 bg-zinc-900/40 border border-zinc-800 rounded-2xl p-4 md:p-5 backdrop-blur-sm">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-800">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-zinc-100">Fila de Transmissão</h3>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 font-mono">
                    {playlist.length}
                  </span>
                </div>

                {playlist.length > 0 && (
                  <button
                    onClick={() => {
                      if (confirm('Limpar toda a fila do estúdio?')) {
                        onUpdatePlaylist([]);
                        pushState({ videoId: null, isPlaying: false });
                      }
                    }}
                    className="cursor-pointer text-xs text-zinc-500 hover:text-red-400 transition-colors"
                  >
                    Limpar Fila
                  </button>
                )}
              </div>

          {/* Queue Items List */}
          <div className="flex-1 overflow-y-auto max-h-[500px] space-y-2 pr-1">
            {playlist.length === 0 ? (
              <div className="py-16 text-center text-zinc-500 text-xs flex flex-col items-center gap-2">
                <Layers className="w-8 h-8 text-zinc-700" />
                <p>Nenhum vídeo na fila de transmissão</p>
                <p className="text-[11px] text-zinc-600">
                  Adicione vídeos abaixo ou pela galeria para montar sua programação.
                </p>
              </div>
            ) : (
              playlist.map((video, index) => {
                const isActive = index === currentIndex;
                return (
                  <div
                    key={`${video.id}-${index}`}
                    onClick={() => handleSelectVideo(index)}
                    className={`cursor-pointer group flex items-center justify-between gap-3 p-2.5 rounded-xl border transition-all ${
                      isActive
                        ? 'bg-emerald-950/40 border-emerald-500/50 shadow-md shadow-emerald-950/20'
                        : 'bg-zinc-900/60 border-zinc-850 hover:bg-zinc-850 hover:border-zinc-750'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className={`text-[11px] font-mono shrink-0 w-5 text-center ${isActive ? 'text-emerald-400 font-bold' : 'text-zinc-500'}`}>
                        {index + 1}
                      </span>

                      {/* Video Thumbnail */}
                      <div className="w-12 h-8 rounded-lg bg-black border border-zinc-800 overflow-hidden shrink-0 relative">
                        {video.thumbnailLink ? (
                          <img
                            src={video.thumbnailLink}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-zinc-700">
                            <Monitor className="w-3.5 h-3.5" />
                          </div>
                        )}
                        {isActive && isPlaying && (
                          <div className="absolute inset-0 bg-emerald-600/30 flex items-center justify-center">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className={`text-xs font-medium truncate ${isActive ? 'text-emerald-200 font-semibold' : 'text-zinc-200'}`}>
                          {video.name}
                        </p>
                        <p className="text-[10px] text-zinc-500 font-mono">
                          {video.resolutionLabel} • {video.sizeFormatted}
                        </p>
                      </div>
                    </div>

                    {/* Item action buttons */}
                    <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100">
                      <button
                        onClick={(e) => movePlaylistItem(index, 'up', e)}
                        disabled={index === 0}
                        title="Subir posição"
                        className="p-1 rounded text-zinc-500 hover:text-white disabled:opacity-20"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={(e) => movePlaylistItem(index, 'down', e)}
                        disabled={index === playlist.length - 1}
                        title="Descer posição"
                        className="p-1 rounded text-zinc-500 hover:text-white disabled:opacity-20"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={(e) => handleRemoveFromPlaylist(index, e)}
                        title="Remover da fila"
                        className="p-1 rounded text-zinc-500 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Quick Add from Collections */}
          {groups.length > 0 && (
            <div className="pt-3 border-t border-zinc-800">
              <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                Adicionar Grupo Rápido à Fila
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {groups.slice(0, 8).map((g) => (
                  <button
                    key={g.id}
                    onClick={() => {
                      const updated = [...playlist, ...g.videos];
                      onUpdatePlaylist(updated);
                      showToast(`${g.videos.length} vídeos adicionados do grupo "${g.name}"!`);
                    }}
                    className="cursor-pointer text-[11px] px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-750 flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3 h-3 text-emerald-400" />
                    <span className="truncate max-w-[120px]">{g.name}</span>
                    <span className="text-[9px] text-zinc-500 font-mono">({g.count})</span>
                  </button>
                ))}
              </div>
            </div>
          )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
export default LiveStudio;
