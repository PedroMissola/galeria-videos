import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { DriveVideo } from '../../types';
import type { VideoGroup } from '../../services/tags';
import { api } from '../../services/api';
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
  Trash2,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  Plus,
  Monitor,
  Sliders,
  RotateCcw,
  Zap,
  AlertTriangle,
  KeyRound,
  Menu,
  Download,
  Search,
  X,
  Unplug,
} from 'lucide-react';
import { StudioSettingsPanel } from './StudioSettingsPanel';
import {
  type StudioVideoConfig,
  loadStudioConfig,
  saveStudioConfig,
  configToCssFilter,
  formatTimecode,
  DEFAULT_STUDIO_CONFIG,
  areConfigsEqual,
  getChangedConfigKeys,
} from '../../services/studioConfig';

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
        <div className="w-full min-h-[300px] flex flex-col items-center justify-center p-6 bg-neutral-950 border border-neutral-800 rounded-xl text-center gap-3 select-none">
          <AlertTriangle className="w-6 h-6 text-neutral-400" />
          <h4 className="text-sm font-medium text-neutral-100">
            Reprodução por hardware indisponível
          </h4>
          <p className="text-xs text-neutral-500 max-w-md">
            O preview continuará em modo de compatibilidade de software.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="cursor-pointer px-3.5 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors"
          >
            Restaurar visualização
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface LivePlaybackState {
  channel: string | null;
  channelKey: string | null;
  currentIndex: number;
  isPlaying: boolean;
  hydrated: boolean;
}

export const DEFAULT_LIVE_PLAYBACK_STATE: LivePlaybackState = {
  channel: null,
  channelKey: null,
  currentIndex: 0,
  isPlaying: false,
  hydrated: false,
};

interface LiveStudioProps {
  playlist: DriveVideo[];
  onUpdatePlaylist: (newPlaylist: DriveVideo[]) => void;
  groups: VideoGroup[];
  favorites: Set<string>;
  driveConnected: boolean;
  onConnectDrive?: () => Promise<any>;
  onBackToGallery?: () => void;
  onOpenMobileMenu?: () => void;
  liveState?: LivePlaybackState;
  onLiveStateChange?: React.Dispatch<React.SetStateAction<LivePlaybackState>>;
}

export const LiveStudio: React.FC<LiveStudioProps> = ({
  playlist,
  onUpdatePlaylist,
  groups,
  driveConnected,
  onConnectDrive,
  onOpenMobileMenu,
  liveState: controlledLiveState,
  onLiveStateChange,
}) => {
  const [internalLiveState, setInternalLiveState] = useState<LivePlaybackState>(
    DEFAULT_LIVE_PLAYBACK_STATE,
  );
  const liveState = controlledLiveState ?? internalLiveState;
  const setLiveState = onLiveStateChange ?? setInternalLiveState;

  const liveChannel = liveState.channel;
  const liveChannelKey = liveState.channelKey;
  const currentIndex = liveState.currentIndex;
  const isPlaying = liveState.isPlaying;
  const isChannelHydrated = liveState.hydrated;

  const setLiveChannel = useCallback(
    (channel: string | null) => setLiveState((prev) => ({ ...prev, channel })),
    [setLiveState],
  );
  const setLiveChannelKey = useCallback(
    (channelKey: string | null) => setLiveState((prev) => ({ ...prev, channelKey })),
    [setLiveState],
  );
  const setCurrentIndex = useCallback(
    (updater: number | ((prev: number) => number)) =>
      setLiveState((prev) => ({
        ...prev,
        currentIndex: typeof updater === 'function' ? updater(prev.currentIndex) : updater,
      })),
    [setLiveState],
  );
  const setIsPlaying = useCallback(
    (isPlayingNext: boolean) => setLiveState((prev) => ({ ...prev, isPlaying: isPlayingNext })),
    [setLiveState],
  );

  const [copiedLink, setCopiedLink] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [isRevoking, setIsRevoking] = useState(false);
  const [isExportingM3u8, setIsExportingM3u8] = useState(false);
  const [studioSearch, setStudioSearch] = useState('');
  const [searchResults, setSearchResults] = useState<DriveVideo[]>([]);
  const [isSearchingVideos, setIsSearchingVideos] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [liveSyncError, setLiveSyncError] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [liveConfig, setLiveConfig] = useState<StudioVideoConfig>(() => loadStudioConfig());
  const [previewConfig, setPreviewConfig] = useState<StudioVideoConfig>(() => loadStudioConfig());
  const [autoApplyToLive, setAutoApplyToLive] = useState(false);

  const hasPendingChanges = !areConfigsEqual(previewConfig, liveConfig);
  const pendingChangesList = getChangedConfigKeys(previewConfig, liveConfig);
  const [activeRightTab, setActiveRightTab] = useState<'queue' | 'settings'>('queue');

  const currentVideo = playlist[currentIndex] || null;

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [previewTime, setPreviewTime] = useState(0);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copiedLinkTimerRef.current) clearTimeout(copiedLinkTimerRef.current);
    };
  }, []);
  const [previewDuration, setPreviewDuration] = useState(0);
  const [videoPreviewError, setVideoPreviewError] = useState(false);
  const [hardwareVideoError, setHardwareVideoError] = useState<string | null>(null);

  // Probe WebGL / Hardware Adapter availability gracefully without obsolete powerPreference
  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const testCanvas = document.createElement('canvas');
      const gl =
        testCanvas.getContext('webgl', { preserveDrawingBuffer: false }) ||
        testCanvas.getContext('experimental-webgl');

      if (!gl) {
        setHardwareVideoError('Aceleração gráfica indisponível. Preview em modo de compatibilidade.');
      }
    } catch {
      setHardwareVideoError('Aceleração gráfica indisponível. Preview em modo de compatibilidade.');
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

  useEffect(() => {
    setVideoPreviewError(false);
    setPreviewTime(0);
  }, [currentVideo?.id]);

  // Initialize or hydrate user's live channel from server without overwriting active OBS state
  useEffect(() => {
    if (isChannelHydrated && liveChannel) return;
    let cancelled = false;
    const initChannel = async () => {
      try {
        const ch = await api.getLiveChannel();
        if (cancelled || !ch?.channel) return;

        let nextIndex = currentIndex;
        let nextPlaying = isPlaying;

        const serverState = await api.getLiveChannelState(ch.channel, ch.key);
        if (cancelled) return;

        if (serverState) {
          nextPlaying = Boolean(serverState.isPlaying);
          if (serverState.videoId) {
            const idx = playlist.findIndex((v) => v.id === serverState.videoId);
            if (idx >= 0) nextIndex = idx;
          }
          if (serverState.videoConfig && typeof serverState.videoConfig === 'object') {
            const merged = { ...DEFAULT_STUDIO_CONFIG, ...serverState.videoConfig };
            setLiveConfig(merged);
            setPreviewConfig(merged);
          }
        }

        localStorage.setItem('live_obs_channel', ch.channel);
        setLiveState((prev) => ({
          ...prev,
          channel: ch.channel,
          channelKey: ch.key ?? null,
          currentIndex: nextIndex,
          isPlaying: nextPlaying,
          hydrated: true,
        }));
      } catch (err) {
        console.warn('Erro ao obter canal live:', err);
      }
    };
    initChannel();
    return () => {
      cancelled = true;
    };
  }, [isChannelHydrated, liveChannel, playlist, currentIndex, isPlaying, setLiveState]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3000);
  }, []);

  useEffect(() => {
    saveStudioConfig(liveConfig);
  }, [liveConfig]);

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

      const cfg = override?.videoConfig !== undefined ? override.videoConfig : liveConfig;
      const vidId = override?.videoId !== undefined ? override.videoId : currentVideo?.id ?? null;
      const playing = override?.isPlaying !== undefined ? override.isPlaying : isPlaying;
      const muted = override?.isMuted !== undefined ? override.isMuted : cfg.isMuted;
      const vol = override?.volume !== undefined ? override.volume : cfg.volume;
      const looping =
        override?.isLooping !== undefined
          ? override.isLooping
          : cfg.loopMode === 'single';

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
        if (liveSyncError) setLiveSyncError(null);
      } catch (err: any) {
        const isAuthErr =
          err?.message?.includes('Sessão expirada') ||
          err?.message?.includes('não conectada') ||
          err?.message?.includes('401');
        if (isAuthErr) {
          setLiveSyncError('Sessão do Google Drive expirada.');
        } else {
          console.warn('Erro ao enviar estado live:', err);
        }
      }
    },
    [liveChannel, currentVideo?.id, isPlaying, liveConfig, liveSyncError],
  );

  const handleApplyToLive = useCallback(() => {
    setLiveConfig(previewConfig);
    saveStudioConfig(previewConfig);
    pushState({
      videoConfig: previewConfig,
      isMuted: previewConfig.isMuted,
      volume: previewConfig.volume,
      isLooping: previewConfig.loopMode === 'single',
    });
    showToast('Ajustes aplicados ao vivo.');
  }, [previewConfig, pushState]);

  const handleDiscardPreviewChanges = useCallback(() => {
    setPreviewConfig(liveConfig);
    showToast('Ajustes descartados.');
  }, [liveConfig]);

  useEffect(() => {
    if (!liveChannel || !isChannelHydrated) return;
    pushState();
    const timer = setInterval(() => {
      pushState();
    }, 3000);
    return () => clearInterval(timer);
  }, [liveChannel, isChannelHydrated, pushState]);

  useEffect(() => {
    if (driveConnected && liveChannel && isChannelHydrated) {
      setLiveSyncError(null);
      setVideoPreviewError(false);
      pushState();
    }
  }, [driveConnected, liveChannel, isChannelHydrated, pushState]);

  const togglePlayPause = () => {
    const nextPlaying = !isPlaying;
    setIsPlaying(nextPlaying);
    pushState({ isPlaying: nextPlaying });
  };

  const playNext = useCallback(() => {
    if (playlist.length === 0) return;
    let nextIndex = currentIndex + 1;
    if (nextIndex >= playlist.length) {
      if (liveConfig.loopMode === 'playlist') {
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
  }, [playlist, currentIndex, liveConfig.loopMode, pushState, setCurrentIndex, setIsPlaying]);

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

  const obsLink = liveChannel
    ? `${window.location.origin}/live/${liveChannel}${liveChannelKey ? `?k=${encodeURIComponent(liveChannelKey)}` : ''}`
    : '';

  const handleCopyObsLink = async () => {
    if (!obsLink) return;
    try {
      await navigator.clipboard?.writeText(obsLink);
      setCopiedLink(true);
      showToast('Link do OBS copiado.');
      if (copiedLinkTimerRef.current) clearTimeout(copiedLinkTimerRef.current);
      copiedLinkTimerRef.current = setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      showToast('Não foi possível copiar o link.');
    }
  };

  const handleRegenerateChannel = async () => {
    if (
      liveChannel &&
      !confirm('Gerar novo link de transmissão? O link antigo no OBS será revogado.')
    ) {
      return;
    }
    setIsRegenerating(true);
    try {
      const ch = await api.createLiveChannel();
      setLiveChannel(ch.channel);
      setLiveChannelKey(ch.key ?? null);
      localStorage.setItem('live_obs_channel', ch.channel);
      showToast('Novo link gerado.');
      pushState();
    } catch {
      showToast('Erro ao regenerar canal.');
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleRevokeChannel = async () => {
    if (!liveChannel) return;
    if (
      !confirm(
        'Revogar o link OBS atual? O OBS perderá a conexão imediatamente até um novo canal ser criado.',
      )
    ) {
      return;
    }
    setIsRevoking(true);
    try {
      await api.revokeLiveChannel(liveChannel);
      localStorage.removeItem('live_obs_channel');
      setLiveChannel(null);
      setLiveChannelKey(null);
      setIsPlaying(false);
      showToast('Canal OBS revogado.');
    } catch {
      showToast('Erro ao revogar canal OBS.');
    } finally {
      setIsRevoking(false);
    }
  };

  const handleExportM3u8 = async () => {
    if (playlist.length === 0 || isExportingM3u8) return;
    setIsExportingM3u8(true);
    try {
      const blob = await api.exportPlaylistM3u8();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'galeria-fundos-playlist.m3u8';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Playlist .m3u8 exportada.');
    } catch {
      showToast('Erro ao exportar playlist.');
    } finally {
      setIsExportingM3u8(false);
    }
  };

  useEffect(() => {
    const q = studioSearch.trim();
    if (!q) {
      setSearchResults([]);
      setIsSearchingVideos(false);
      return;
    }

    const controller = new AbortController();
    setIsSearchingVideos(true);
    const timer = setTimeout(() => {
      api
        .queryVideos({ q, limit: 12 }, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setSearchResults(res.items ?? []);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsSearchingVideos(false);
        });
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [studioSearch]);

  return (
    <div className="flex-1 flex flex-col max-w-[1600px] w-full mx-auto p-4 sm:p-6 gap-5 selection:bg-white selection:text-black">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-4 right-4 z-50 bg-neutral-950 border border-neutral-700 text-neutral-100 px-3.5 py-2 rounded-lg shadow-2xl text-xs font-medium flex items-center gap-2">
          <Check className="w-3.5 h-3.5 text-white" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Drive Warning Banner */}
      {(!driveConnected || liveSyncError) && (
        <div className="bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-neutral-200">
            <AlertTriangle className="w-4 h-4 text-neutral-400 shrink-0" />
            <span>{liveSyncError || 'Google Drive desconectado.'}</span>
          </div>
          {onConnectDrive && (
            <button
              type="button"
              onClick={async () => {
                if (isReconnecting) return;
                setIsReconnecting(true);
                try {
                  await onConnectDrive();
                  setLiveSyncError(null);
                  setVideoPreviewError(false);
                  showToast('Drive conectado.');
                } catch {
                  showToast('Falha ao conectar Drive.');
                } finally {
                  setIsReconnecting(false);
                }
              }}
              disabled={isReconnecting}
              className="cursor-pointer shrink-0 px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black font-medium text-xs transition-colors flex items-center gap-1.5 disabled:opacity-60"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{isReconnecting ? 'Reconectando...' : 'Conectar Drive'}</span>
            </button>
          )}
        </div>
      )}

      {/* Compact Top OBS Bar */}
      <div className="bg-neutral-950 border border-neutral-900 rounded-xl px-4 py-3 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="Abrir menu"
              className="cursor-pointer lg:hidden p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white transition-colors"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <Radio className="w-4 h-4 text-neutral-300 shrink-0" />
          <h2 className="text-sm font-medium text-white">Estúdio OBS</h2>
          {isPlaying && (
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-neutral-900 text-white border border-neutral-700 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              AO VIVO
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          {liveChannel && (
            <div className="flex items-center gap-2 bg-black border border-neutral-800 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-neutral-400 max-w-full sm:max-w-xs truncate">
              <span className="truncate">{obsLink}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleCopyObsLink}
            disabled={!liveChannel}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors disabled:opacity-40"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Copiado' : 'Copiar link OBS'}</span>
          </button>

          {liveChannel && (
            <a
              href={obsLink}
              target="_blank"
              rel="noopener noreferrer"
              title="Visualizar transmissão"
              className="p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white border border-neutral-800 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}

          {liveChannel ? (
            <>
              <button
                type="button"
                onClick={handleRegenerateChannel}
                disabled={isRegenerating || isRevoking}
                title="Gerar novo link"
                className="cursor-pointer p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-400 hover:text-white border border-neutral-800 transition-colors disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handleRevokeChannel}
                disabled={isRevoking || isRegenerating}
                title="Revogar canal OBS"
                className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white border border-neutral-800 text-xs transition-colors disabled:opacity-40"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Revogar</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleRegenerateChannel}
              disabled={isRegenerating}
              className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
              <span>Criar canal OBS</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Preview & Playback Controls */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          {/* Preview Header */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-2">
              <Monitor className="w-3.5 h-3.5 text-neutral-400" />
              <span className="font-medium text-neutral-200">Preview</span>
              <span className="text-[11px] font-mono text-neutral-500">
                {previewConfig.aspectPreset} · {previewConfig.outputWidth}×{previewConfig.outputHeight}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {hasPendingChanges && (
                <>
                  <button
                    type="button"
                    onClick={handleApplyToLive}
                    className="cursor-pointer px-2.5 py-1 rounded-lg bg-white hover:bg-neutral-200 text-black font-medium text-xs flex items-center gap-1 transition-colors"
                  >
                    <Zap className="w-3 h-3 fill-current" />
                    <span>Aplicar no OBS</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDiscardPreviewChanges}
                    className="cursor-pointer text-[11px] text-neutral-400 hover:text-white px-2 py-1 rounded-lg hover:bg-neutral-900 transition-colors"
                  >
                    Descartar
                  </button>
                </>
              )}

              {(previewConfig.zoom !== 1 ||
                previewConfig.offsetX !== 0 ||
                previewConfig.offsetY !== 0 ||
                previewConfig.padding !== 0) && (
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
                    showToast('Enquadramento redefinido.');
                  }}
                  className="cursor-pointer text-[11px] text-neutral-400 hover:text-white flex items-center gap-1 px-2 py-1 rounded-lg bg-neutral-950 border border-neutral-800 transition-colors"
                  title="Resetar enquadramento"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{previewConfig.zoom}×</span>
                </button>
              )}
            </div>
          </div>

          {hardwareVideoError && (
            <div className="px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-400 text-xs flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{hardwareVideoError}</span>
            </div>
          )}

          {/* Master Video Preview */}
          <div className="w-full flex items-center justify-center min-h-[320px] max-h-[480px] p-2 bg-neutral-950 rounded-xl border border-neutral-900">
            <PreviewErrorBoundary>
              <div
                className="relative border border-neutral-800 rounded-lg overflow-hidden flex items-center justify-center select-none"
                style={{
                  aspectRatio: `${previewConfig.outputWidth} / ${previewConfig.outputHeight}`,
                  maxHeight: '450px',
                  maxWidth: '100%',
                  width: `min(100%, calc(450px * ${previewConfig.outputWidth} / ${previewConfig.outputHeight}))`,
                  backgroundColor: previewConfig.backgroundColor || '#000000',
                }}
              >
                {currentVideo ? (
                  <div className="relative w-full h-full overflow-hidden flex items-center justify-center">
                    {!videoPreviewError ? (
                      <video
                        ref={previewVideoRef}
                        key={currentVideo.id}
                        src={`/api/media/${encodeURIComponent(currentVideo.id)}/stream`}
                        poster={`/api/media/${encodeURIComponent(currentVideo.id)}/thumbnail?w=960`}
                        playsInline
                        muted={previewConfig.isMuted}
                        style={{
                          objectFit: previewConfig.fillMode,
                          objectPosition: `${
                            previewConfig.alignX === 'left'
                              ? '0%'
                              : previewConfig.alignX === 'right'
                              ? '100%'
                              : '50%'
                          } ${
                            previewConfig.alignY === 'top'
                              ? '0%'
                              : previewConfig.alignY === 'bottom'
                              ? '100%'
                              : '50%'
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
                        <img
                          src={`/api/media/${encodeURIComponent(currentVideo.id)}/thumbnail?w=960`}
                          alt={currentVideo.name}
                            style={{
                              objectFit: previewConfig.fillMode,
                              objectPosition: `${
                                previewConfig.alignX === 'left'
                                  ? '0%'
                                  : previewConfig.alignX === 'right'
                                  ? '100%'
                                  : '50%'
                              } ${
                                previewConfig.alignY === 'top'
                                  ? '0%'
                                  : previewConfig.alignY === 'bottom'
                                  ? '100%'
                                  : '50%'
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
                        {videoPreviewError && (
                          <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center p-4 text-center z-20 gap-2.5">
                            <p className="text-xs font-medium text-neutral-200">
                              Stream indisponível no preview
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setVideoPreviewError(false);
                                if (previewVideoRef.current && liveChannel) {
                                  previewVideoRef.current.src = `/api/media/${encodeURIComponent(currentVideo.id)}/stream?retry=${Date.now()}`;
                                  previewVideoRef.current.load();
                                }
                              }}
                              className="cursor-pointer px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium flex items-center gap-1.5 transition-colors"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Reconectar</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Safe Area */}
                    {previewConfig.showSafeArea && (
                      <div className="absolute inset-0 pointer-events-none z-30 flex items-center justify-center">
                        <div className="w-[93%] h-[93%] border border-white/40 border-dashed absolute" />
                        <div className="w-[90%] h-[90%] border border-white/60 border-dashed absolute flex items-center justify-center">
                          <div className="w-4 h-0.5 bg-white/60 absolute" />
                          <div className="h-4 w-0.5 bg-white/60 absolute" />
                        </div>
                      </div>
                    )}

                    {/* Rule of Thirds Grid */}
                    {previewConfig.showGrid && (
                      <div className="absolute inset-0 pointer-events-none z-30 grid grid-cols-3 grid-rows-3">
                        <div className="border-r border-b border-white/25" />
                        <div className="border-r border-b border-white/25" />
                        <div className="border-b border-white/25" />
                        <div className="border-r border-b border-white/25" />
                        <div className="border-r border-b border-white/25" />
                        <div className="border-b border-white/25" />
                        <div className="border-r border-white/25" />
                        <div className="border-r border-white/25" />
                        <div />
                      </div>
                    )}

                    {/* Timecode Overlay */}
                    {previewConfig.showTimecode && (
                      <div className="absolute bottom-3 right-3 z-40 pointer-events-none bg-black/80 px-2.5 py-1 rounded-md border border-white/15 text-[11px] font-mono text-white">
                        {formatTimecode(previewTime)} / {formatTimecode(previewDuration)}
                      </div>
                    )}

                    {/* Title Overlay */}
                    {previewConfig.showTitle && (
                      <div className="absolute top-3 right-3 z-40 pointer-events-none bg-black/80 px-2.5 py-1 rounded-md border border-white/15 text-xs font-medium text-white max-w-xs truncate">
                        {currentVideo.name}
                      </div>
                    )}

                    {/* Status Corner */}
                    <div className="absolute top-3 left-3 z-40 pointer-events-none flex items-center gap-1.5 bg-black/80 px-2 py-1 rounded-md border border-white/10 text-[10px] font-mono text-neutral-200">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          hasPendingChanges
                            ? 'bg-neutral-400 animate-ping'
                            : isPlaying
                            ? 'bg-white animate-pulse'
                            : 'bg-neutral-600'
                        }`}
                      />
                      <span>
                        {hasPendingChanges ? 'PREVIEW' : isPlaying ? 'AO VIVO' : 'PAUSA'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center text-center p-6 text-neutral-500 gap-2">
                    <Tv className="w-9 h-9 text-neutral-700" />
                    <p className="text-xs font-medium text-neutral-400">Nenhum vídeo na fila</p>
                  </div>
                )}
              </div>
            </PreviewErrorBoundary>
          </div>

          {/* Playback Controls */}
          <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-3.5 flex flex-col gap-3">
            <div className="min-w-0">
              <h3 className="text-xs font-medium text-neutral-100 truncate">
                {currentVideo ? currentVideo.name : 'Nenhum vídeo selecionado'}
              </h3>
              {currentVideo && (
                <p className="text-[11px] text-neutral-500 font-mono mt-0.5 truncate">
                  {currentVideo.resolutionLabel} · {currentVideo.sizeFormatted} · {currentVideo.folderName}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between pt-2.5 border-t border-neutral-900 gap-3 flex-wrap">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={playPrevious}
                  disabled={playlist.length <= 1}
                  className="cursor-pointer p-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 disabled:opacity-40 transition-colors"
                  title="Anterior"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={togglePlayPause}
                  disabled={!currentVideo}
                  className="cursor-pointer px-3.5 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black font-medium text-xs flex items-center gap-1.5 disabled:opacity-40 transition-colors"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pausar</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Transmitir</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={playNext}
                  disabled={playlist.length <= 1}
                  className="cursor-pointer p-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 disabled:opacity-40 transition-colors"
                  title="Próximo"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const nextLoopMode: StudioVideoConfig['loopMode'] =
                      liveConfig.loopMode === 'single'
                        ? 'playlist'
                        : liveConfig.loopMode === 'playlist'
                        ? 'none'
                        : 'single';
                    const nextLive = { ...liveConfig, loopMode: nextLoopMode };
                    setLiveConfig(nextLive);
                    setPreviewConfig((prev) => ({ ...prev, loopMode: nextLoopMode }));
                    pushState({ videoConfig: nextLive, isLooping: nextLoopMode === 'single' });
                  }}
                  className="cursor-pointer px-2.5 py-1.5 rounded-lg border border-neutral-800 bg-neutral-900 hover:bg-neutral-800 text-neutral-300 text-xs font-medium flex items-center gap-1.5 transition-colors"
                  title="Modo de repetição"
                >
                  {liveConfig.loopMode === 'single' ? (
                    <>
                      <Repeat1 className="w-3.5 h-3.5" />
                      <span>Loop vídeo</span>
                    </>
                  ) : liveConfig.loopMode === 'playlist' ? (
                    <>
                      <Repeat className="w-3.5 h-3.5" />
                      <span>Loop fila</span>
                    </>
                  ) : (
                    <span>Sequencial</span>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !liveConfig.isMuted;
                    const nextLive = { ...liveConfig, isMuted: nextMuted };
                    setLiveConfig(nextLive);
                    setPreviewConfig((prev) => ({ ...prev, isMuted: nextMuted }));
                    pushState({ videoConfig: nextLive, isMuted: nextMuted });
                  }}
                  className={`cursor-pointer p-1.5 rounded-lg border transition-colors ${
                    liveConfig.isMuted
                      ? 'bg-neutral-900 border-neutral-800 text-neutral-400'
                      : 'bg-white border-white text-black'
                  }`}
                  title={liveConfig.isMuted ? 'Mudo' : 'Áudio ativo'}
                >
                  {liveConfig.isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>

                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={liveConfig.volume}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    const nextLive = { ...liveConfig, volume: val };
                    setLiveConfig(nextLive);
                    setPreviewConfig((prev) => ({ ...prev, volume: val }));
                    pushState({ videoConfig: nextLive, volume: val });
                  }}
                  className="w-20 accent-white cursor-pointer"
                  title={`Volume: ${Math.round(liveConfig.volume * 100)}%`}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Queue or Settings */}
        <div className="lg:col-span-5 flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-1 bg-neutral-950 border border-neutral-900 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setActiveRightTab('queue')}
              className={`cursor-pointer py-1.5 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-2 transition-colors ${
                activeRightTab === 'queue'
                  ? 'bg-white text-black'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Fila ({playlist.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveRightTab('settings')}
              className={`cursor-pointer py-1.5 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-2 transition-colors relative ${
                activeRightTab === 'settings'
                  ? 'bg-white text-black'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Ajustes</span>
              {hasPendingChanges && (
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    activeRightTab === 'settings' ? 'bg-black' : 'bg-white'
                  }`}
                />
              )}
            </button>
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
                  pushState({
                    videoConfig: DEFAULT_STUDIO_CONFIG,
                    isMuted: DEFAULT_STUDIO_CONFIG.isMuted,
                    volume: DEFAULT_STUDIO_CONFIG.volume,
                    isLooping: true,
                  });
                  showToast('Ajustes restaurados.');
                } else {
                  showToast('Ajustes restaurados no preview.');
                }
              }}
            />
          ) : (
            <div className="flex flex-col gap-3 bg-neutral-950 border border-neutral-900 rounded-xl p-4">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-neutral-900">
                <span className="text-xs font-medium text-neutral-200">
                  Fila ({playlist.length})
                </span>

                <div className="flex items-center gap-2">
                  {playlist.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={handleExportM3u8}
                        disabled={isExportingM3u8}
                        title="Exportar playlist em formato .m3u8"
                        className="cursor-pointer inline-flex items-center gap-1 px-2 py-1 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[11px] text-neutral-300 hover:text-white transition-colors disabled:opacity-40"
                      >
                        <Download className="w-3 h-3" />
                        <span>.m3u8</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (confirm('Limpar toda a fila do estúdio?')) {
                            onUpdatePlaylist([]);
                            pushState({ videoId: null, isPlaying: false });
                          }
                        }}
                        className="cursor-pointer text-[11px] text-neutral-500 hover:text-white transition-colors"
                      >
                        Limpar
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Inline Studio Video Search */}
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={studioSearch}
                    onChange={(e) => setStudioSearch(e.target.value)}
                    placeholder="Buscar vídeo para adicionar à fila..."
                    className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-black border border-neutral-800 focus:border-neutral-600 text-xs text-neutral-100 placeholder:text-neutral-600 outline-none transition-colors"
                  />
                  {studioSearch && (
                    <button
                      type="button"
                      onClick={() => setStudioSearch('')}
                      className="cursor-pointer absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-neutral-500 hover:text-white"
                      title="Limpar busca"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {studioSearch.trim() !== '' && (
                  <div className="rounded-lg bg-black border border-neutral-800 max-h-44 overflow-y-auto scrollbar-thin divide-y divide-neutral-900">
                    {isSearchingVideos ? (
                      <p className="py-3 text-center text-[11px] text-neutral-500">Buscando...</p>
                    ) : searchResults.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-neutral-500">
                        Nenhum vídeo encontrado.
                      </p>
                    ) : (
                      searchResults.map((v) => {
                        const alreadyAdded = playlist.some((p) => p.id === v.id);
                        return (
                          <div
                            key={v.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-neutral-900/60"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={`/api/media/${encodeURIComponent(v.id)}/thumbnail?w=320`}
                                alt=""
                                className="w-9 h-6 rounded object-cover bg-neutral-900 border border-neutral-800 shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-[11px] text-neutral-200 truncate">{v.name}</p>
                                <p className="text-[10px] text-neutral-500 font-mono">
                                  {v.resolutionLabel} · {v.sizeFormatted}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                onUpdatePlaylist([...playlist, v]);
                                showToast(`"${v.name}" adicionado à fila.`);
                              }}
                              className="cursor-pointer shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-neutral-900 hover:bg-white hover:text-black border border-neutral-800 text-[11px] text-neutral-200 transition-colors"
                              title={alreadyAdded ? 'Adicionar novamente' : 'Adicionar à fila'}
                            >
                              {alreadyAdded ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Plus className="w-3 h-3" />
                              )}
                              <span>Add</span>
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto scrollbar-thin max-h-[460px] space-y-1.5 pr-1">
                {playlist.length === 0 ? (
                  <div className="py-14 text-center text-neutral-500 text-xs flex flex-col items-center gap-2">
                    <Layers className="w-7 h-7 text-neutral-700" />
                    <p>Fila vazia</p>
                  </div>
                ) : (
                  playlist.map((video, index) => {
                    const isActive = index === currentIndex;
                    return (
                      <div
                        key={`${video.id}-${index}`}
                        role="button"
                        tabIndex={0}
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => handleSelectVideo(index)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectVideo(index);
                          }
                        }}
                        className={`cursor-pointer group flex items-center justify-between gap-2.5 p-2 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                          isActive
                            ? 'bg-neutral-900 border-white/40'
                            : 'bg-black border-neutral-900 hover:border-neutral-700'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`text-[11px] font-mono shrink-0 w-4 text-center ${
                              isActive ? 'text-white font-semibold' : 'text-neutral-600'
                            }`}
                          >
                            {index + 1}
                          </span>

                          <div className="w-11 h-7 rounded bg-black border border-neutral-800 overflow-hidden shrink-0">
                            <img
                              src={`/api/media/${encodeURIComponent(video.id)}/thumbnail?w=480`}
                              alt=""
                              className="w-full h-full object-cover"
                            />
                          </div>

                          <div className="min-w-0">
                            <p
                              className={`text-xs truncate ${
                                isActive ? 'text-white font-medium' : 'text-neutral-300'
                              }`}
                            >
                              {video.name}
                            </p>
                            <p className="text-[10px] text-neutral-500 font-mono">
                              {video.resolutionLabel} · {video.sizeFormatted}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={(e) => movePlaylistItem(index, 'up', e)}
                            disabled={index === 0}
                            title="Subir"
                            aria-label="Subir na fila"
                            className="cursor-pointer p-1 rounded text-neutral-500 hover:text-white disabled:opacity-20"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => movePlaylistItem(index, 'down', e)}
                            disabled={index === playlist.length - 1}
                            title="Descer"
                            aria-label="Descer na fila"
                            className="cursor-pointer p-1 rounded text-neutral-500 hover:text-white disabled:opacity-20"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => handleRemoveFromPlaylist(index, e)}
                            title="Remover"
                            aria-label="Remover da fila"
                            className="cursor-pointer p-1 rounded text-neutral-500 hover:text-white transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {groups.length > 0 && (
                <div className="pt-3 border-t border-neutral-900">
                  <p className="text-[10px] font-medium text-neutral-500 uppercase tracking-wider mb-2">
                    Adicionar grupo
                  </p>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto scrollbar-thin">
                    {groups.slice(0, 8).map((g) => (
                      <button
                        type="button"
                        key={g.id}
                        onClick={() => {
                          const updated = [...playlist, ...g.videos];
                          onUpdatePlaylist(updated);
                          showToast(`${g.videos.length} vídeos adicionados.`);
                        }}
                        className="cursor-pointer text-[11px] px-2 py-1 rounded-md bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-800 flex items-center gap-1 transition-colors"
                      >
                        <Plus className="w-3 h-3 text-neutral-400" />
                        <span className="truncate max-w-[120px]">{g.name}</span>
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
