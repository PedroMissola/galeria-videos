import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Download,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Check,
  Copy,
  Star,
  Repeat,
  RefreshCw,
} from 'lucide-react';
import type { DriveVideo } from '../../types';
import { api } from '../../services/api';
import Hls from 'hls.js';

function getSafeDriveUrl(webViewLink: string | undefined, videoId: string): string {
  const fallback = `https://drive.google.com/file/d/${encodeURIComponent(videoId)}/view`;
  if (!webViewLink) return fallback;
  try {
    const parsed = new URL(webViewLink);
    return parsed.protocol === 'https:' ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}

interface VideoPlayerModalProps {
  video: DriveVideo | null;
  onClose: () => void;
  onSelectVideo?: (video: DriveVideo) => void;
  onNext?: () => void;
  onPrev?: () => void;
  hasNext: boolean;
  hasPrev: boolean;
  currentIndex: number;
  totalCount: number;
  accessToken?: string | null;
  isFavorite: boolean;
  onToggleFavorite: (videoId: string) => void;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  video,
  onClose,
  onSelectVideo,
  onNext,
  onPrev,
  hasNext,
  hasPrev,
  currentIndex,
  totalCount,
  isFavorite,
  onToggleFavorite,
}) => {
  const [copied, setCopied] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [streamError, setStreamError] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [similarVideos, setSimilarVideos] = useState<DriveVideo[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setStreamError(false);
    setRetryToken(0);
  }, [video?.id]);

  useEffect(() => {
    if (!video?.id) {
      setSimilarVideos([]);
      setLoadingSimilar(false);
      return;
    }

    let cancelled = false;
    setLoadingSimilar(true);
    api
      .getSimilarVideos(video.id)
      .then((list) => {
        if (!cancelled) setSimilarVideos(list);
      })
      .catch(() => {
        if (!cancelled) setSimilarVideos([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSimilar(false);
      });

    return () => {
      cancelled = true;
    };
  }, [video?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, video?.id, retryToken]);

  // Entrega do vídeo: HLS segmentado quando disponível, com queda automática para o stream direto
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !video) return;

    const directUrl = `/api/media/${encodeURIComponent(video.id)}/stream${
      retryToken > 0 ? `?r=${retryToken}` : ''
    }`;
    const hlsUrl = `/api/media/${encodeURIComponent(video.id)}/hls/index.m3u8${
      retryToken > 0 ? `?r=${retryToken}` : ''
    }`;

    let hls: Hls | null = null;
    let disposed = false;

    const fallbackToDirect = () => {
      if (disposed) return;
      if (hls) {
        hls.destroy();
        hls = null;
      }
      el.src = directUrl;
      el.load();
      el.play().catch(() => {});
    };

    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, maxBufferLength: 30, backBufferLength: 30 });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        fallbackToDirect();
      });
      hls.loadSource(hlsUrl);
      hls.attachMedia(el);
    } else {
      el.src = directUrl;
    }

    return () => {
      disposed = true;
      if (hls) {
        hls.destroy();
        hls = null;
      }
    };
  }, [video?.id, retryToken]);

  // Monitoramento de rebuffer: mede o tempo travado e reporta ao backend
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !video) return;

    let startedAt: number | null = null;

    const markStart = () => {
      if (el.currentTime <= 0) return;
      if (startedAt === null) startedAt = Date.now();
    };

    const markEnd = () => {
      if (startedAt === null) return;
      const durationMs = Date.now() - startedAt;
      startedAt = null;
      if (durationMs < 300) return;

      const payload = JSON.stringify({
        durationMs: Math.round(durationMs),
        positionSeconds: Math.round(el.currentTime),
      });

      try {
        fetch(`/api/media/${encodeURIComponent(video.id)}/rebuffer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
          credentials: 'same-origin',
        }).catch(() => {});
      } catch {
        // métrica é acessória
      }
    };

    el.addEventListener('waiting', markStart);
    el.addEventListener('stalled', markStart);
    el.addEventListener('playing', markEnd);
    el.addEventListener('canplay', markEnd);

    return () => {
      el.removeEventListener('waiting', markStart);
      el.removeEventListener('stalled', markStart);
      el.removeEventListener('playing', markEnd);
      el.removeEventListener('canplay', markEnd);
    };
  }, [video?.id, retryToken]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        if (containerRef.current) {
          await containerRef.current.requestFullscreen();
        }
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.warn('Fullscreen error:', err);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'ArrowRight' && hasNext && onNext) {
        onNext();
      } else if (e.key === 'ArrowLeft' && hasPrev && onPrev) {
        onPrev();
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'l') {
        setIsLooping((prev) => !prev);
      } else if (e.key.toLowerCase() === 'm' && videoRef.current) {
        videoRef.current.muted = !videoRef.current.muted;
      } else if (e.key === ' ' && videoRef.current) {
        if (target?.closest?.('button, a, select, input, textarea')) return;
        e.preventDefault();
        if (videoRef.current.paused) {
          videoRef.current.play().catch(() => {});
        } else {
          videoRef.current.pause();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, onNext, onPrev, hasNext, hasPrev]);

  if (!video) return null;

  const posterUrl = `/api/media/${encodeURIComponent(video.id)}/thumbnail?w=1200`;
  const downloadUrl = `/api/media/${encodeURIComponent(video.id)}/download`;

  const safeDriveUrl = getSafeDriveUrl(video.webViewLink, video.id);

  const copyDriveLink = async () => {
    try {
      await navigator.clipboard?.writeText(safeDriveUrl);
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const metaParts = [
    video.resolutionLabel,
    video.durationSeconds > 0 ? video.durationFormatted : null,
    video.sizeFormatted || null,
    video.folderName,
  ].filter(Boolean);

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-player-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm p-2 sm:p-4 md:p-6"
      onClick={onClose}
    >
      <div
        className="relative z-10 w-full max-w-5xl max-h-[92vh] flex flex-col bg-neutral-950 border border-neutral-800 rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-neutral-900 flex items-center justify-between gap-3 bg-neutral-950">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-[11px] px-2 py-0.5 rounded bg-neutral-900 text-neutral-400 font-mono border border-neutral-800 shrink-0">
              {currentIndex + 1} / {totalCount}
            </span>
            <h2 id="video-player-title" className="text-sm font-medium text-neutral-100 truncate" title={video.name}>
              {video.name}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsLooping((p) => !p)}
              title={isLooping ? 'Loop ativado (L)' : 'Loop desativado (L)'}
              aria-label={isLooping ? 'Desativar loop' : 'Ativar loop'}
              className={`cursor-pointer p-1.5 rounded-lg transition-colors ${
                isLooping
                  ? 'bg-white text-black'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
              }`}
            >
              <Repeat className="w-4 h-4" />
            </button>

            <select
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              title="Velocidade"
              className="cursor-pointer bg-neutral-900 border border-neutral-800 rounded-lg px-2 py-1 text-xs text-neutral-200 focus:outline-none focus:border-neutral-600"
            >
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2x</option>
            </select>

            <button
              type="button"
              onClick={toggleFullscreen}
              title="Tela cheia (F)"
              aria-label="Tela cheia"
              className="cursor-pointer p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors hidden sm:block"
            >
              <Maximize2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              title="Fechar (Esc)"
              aria-label="Fechar player"
              className="cursor-pointer p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Video Display */}
        <div className="relative flex-1 bg-black flex items-center justify-center min-h-[340px] sm:min-h-[440px] md:min-h-[500px]">
          {hasPrev && onPrev && (
            <button
              type="button"
              onClick={onPrev}
              title="Anterior"
              aria-label="Vídeo anterior"
              className="cursor-pointer absolute left-3 z-20 p-2 rounded-full bg-black/70 hover:bg-neutral-900 text-white border border-white/15 transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          {hasNext && onNext && (
            <button
              type="button"
              onClick={onNext}
              title="Próximo"
              aria-label="Próximo vídeo"
              className="cursor-pointer absolute right-3 z-20 p-2 rounded-full bg-black/70 hover:bg-neutral-900 text-white border border-white/15 transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}

          {streamError ? (
            <div className="flex flex-col items-center justify-center p-6 text-center gap-3">
              <p className="text-sm text-neutral-200 font-medium">
                Não foi possível reproduzir este vídeo no navegador.
              </p>
              <div className="flex items-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStreamError(false);
                    setRetryToken((t) => t + 1);
                  }}
                  className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-medium"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Tentar novamente</span>
                </button>
                <a
                  href={safeDriveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium"
                >
                  <span>Abrir no Drive</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          ) : (
            <video
              key={`${video.id}-${retryToken}`}
              ref={videoRef}
              poster={posterUrl}
              controls
              autoPlay
              playsInline
              preload="metadata"
              loop={isLooping}
              onLoadedMetadata={(e) => {
                e.currentTarget.playbackRate = playbackRate;
              }}
              onError={() => setStreamError(true)}
              className={`w-full h-full object-contain bg-black ${
                similarVideos.length > 0 ? 'max-h-[58vh]' : 'max-h-[70vh]'
              }`}
            />
          )}
        </div>

        {/* Footer Info & Actions */}
        <div className="px-4 py-3 bg-neutral-950 border-t border-neutral-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <p className="text-xs text-neutral-400 font-mono truncate">
            {metaParts.join(' · ')}
          </p>

          <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
            <button
              type="button"
              onClick={copyDriveLink}
              title="Copiar link"
              aria-label="Copiar link"
              className="cursor-pointer p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
            </button>

            {video.webViewLink && (
              <a
                href={safeDriveUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Abrir no Drive"
                aria-label="Abrir no Drive"
                className="p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            <button
              type="button"
              onClick={() => onToggleFavorite(video.id)}
              className={`cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                isFavorite
                  ? 'bg-white text-black border-white'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-800'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
              <span>{isFavorite ? 'Favoritado' : 'Favoritar'}</span>
            </button>

            <a
              href={downloadUrl}
              download={video.name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar</span>
            </a>
          </div>
        </div>

        {/* Outros formatos do mesmo vídeo */}
        {(loadingSimilar || similarVideos.length > 0) && (
          <div className="px-4 py-2.5 bg-black border-t border-neutral-900 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-neutral-500">
              <span className="uppercase tracking-wider font-medium">
                Outros formatos{similarVideos.length > 0 ? ` (${similarVideos.length})` : ''}
              </span>
              {loadingSimilar && <span>Carregando...</span>}
            </div>

            {similarVideos.length > 0 && (
              <div className="flex gap-2 overflow-x-auto scrollbar-thin pb-1">
                {similarVideos.map((sim) => (
                  <button
                    key={sim.id}
                    type="button"
                    onClick={() => onSelectVideo?.(sim)}
                    className="cursor-pointer group w-36 shrink-0 text-left rounded-lg bg-neutral-950 border border-neutral-900 hover:border-neutral-700 overflow-hidden transition-colors"
                  >
                    <div className="aspect-video bg-neutral-900 overflow-hidden">
                      <img
                        src={`/api/media/${encodeURIComponent(sim.id)}/thumbnail?w=320`}
                        alt={sim.name}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                    </div>
                    <div className="p-1.5">
                      <p className="text-[11px] text-neutral-300 group-hover:text-white truncate">
                        {sim.name}
                      </p>
                      <p className="text-[10px] text-neutral-500 font-mono truncate">
                        {sim.resolutionLabel}
                        {sim.sizeFormatted ? ` · ${sim.sizeFormatted}` : ''}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default VideoPlayerModal;
