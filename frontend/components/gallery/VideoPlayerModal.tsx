import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Download,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Folder,
  HardDrive,
  Clock,
  Monitor,
  Check,
  Copy,
  Star,
  Repeat,
  RefreshCw,
} from 'lucide-react';
import type { DriveVideo } from '../../types';

interface VideoPlayerModalProps {
  video: DriveVideo | null;
  onClose: () => void;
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setStreamError(false);
    setRetryToken(0);
  }, [video?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, video?.id]);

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
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;

      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && hasNext && onNext) {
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

  const streamUrl = `/api/media/${encodeURIComponent(video.id)}/stream${retryToken > 0 ? `?r=${retryToken}` : ''}`;
  const posterUrl = `/api/media/${encodeURIComponent(video.id)}/thumbnail?w=1200`;
  const downloadUrl = `/api/media/${encodeURIComponent(video.id)}/download`;

  const copyDriveLink = () => {
    const link = video.webViewLink || `https://drive.google.com/file/d/${video.id}/view`;
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-2 sm:p-4 md:p-6 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative z-10 w-full max-w-5xl max-h-[92vh] flex flex-col bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header Bar */}
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-3 bg-zinc-950/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xs px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 font-mono font-medium border border-blue-500/20 shrink-0">
              {currentIndex + 1} / {totalCount}
            </span>
            <h2 className="text-sm font-semibold text-zinc-100 truncate" title={video.name}>
              {video.name}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setIsLooping((p) => !p)}
              title={isLooping ? 'Loop ativado (L)' : 'Loop desativado (L)'}
              className={`cursor-pointer p-2 rounded-xl transition-colors ${
                isLooping
                  ? 'bg-blue-600/20 text-blue-400 border border-blue-500/30'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <Repeat className="w-4 h-4" />
            </button>

            <select
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              title="Velocidade de reprodução"
              className="cursor-pointer bg-zinc-900 border border-zinc-800 rounded-xl px-2 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
            >
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2x</option>
            </select>

            <button
              onClick={copyDriveLink}
              title="Copiar link do Google Drive"
              className="cursor-pointer p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>

            {video.webViewLink && (
              <a
                href={video.webViewLink}
                target="_blank"
                rel="noopener noreferrer"
                title="Abrir no Google Drive"
                className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            )}

            <button
              onClick={toggleFullscreen}
              title="Tela cheia (F)"
              className="cursor-pointer p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors hidden sm:block"
            >
              <Maximize2 className="w-4 h-4" />
            </button>

            <button
              onClick={onClose}
              title="Fechar (Esc)"
              className="cursor-pointer p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Video Player Display */}
        <div className="relative flex-1 bg-black flex items-center justify-center min-h-[360px] sm:min-h-[460px] md:min-h-[520px]">
          {hasPrev && onPrev && (
            <button
              onClick={onPrev}
              title="Vídeo anterior (Seta esquerda)"
              className="cursor-pointer absolute left-3 z-20 p-2.5 rounded-full bg-black/60 hover:bg-zinc-900/90 text-white border border-white/10 backdrop-blur-md transition-all hover:scale-105"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          {hasNext && onNext && (
            <button
              onClick={onNext}
              title="Próximo vídeo (Seta direita)"
              className="cursor-pointer absolute right-3 z-20 p-2.5 rounded-full bg-black/60 hover:bg-zinc-900/90 text-white border border-white/10 backdrop-blur-md transition-all hover:scale-105"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}

          {streamError ? (
            <div className="flex flex-col items-center justify-center p-6 text-center gap-3">
              <p className="text-sm text-zinc-300 font-medium">
                Não foi possível reproduzir este vídeo diretamente no navegador.
              </p>
              <p className="text-xs text-zinc-500 max-w-md">
                O formato/codec pode não ser suportado nativamente ou a autorização do Google Drive precisa ser reconectada.
              </p>
              <div className="flex items-center gap-2 mt-2">
                <button
                  onClick={() => {
                    setStreamError(false);
                    setRetryToken((t) => t + 1);
                  }}
                  className="cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Tentar novamente</span>
                </button>
                <a
                  href={video.webViewLink || `https://drive.google.com/file/d/${video.id}/view`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                >
                  <span>Abrir no Google Drive</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          ) : (
            <video
              key={`${video.id}-${retryToken}`}
              ref={videoRef}
              src={streamUrl}
              poster={posterUrl}
              controls
              autoPlay
              playsInline
              preload="metadata"
              loop={isLooping}
              onError={() => setStreamError(true)}
              className="w-full h-full max-h-[70vh] object-contain bg-black"
            />
          )}
        </div>

        {/* Footer Info & Actions */}
        <div className="p-4 bg-zinc-950 border-t border-zinc-800/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`font-semibold px-2.5 py-1 rounded-lg border ${
                video.isUltrawide
                  ? 'bg-purple-500/20 text-purple-300 border-purple-500/30'
                  : video.is4K
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                  : 'bg-blue-500/20 text-blue-300 border-blue-500/30'
              }`}
            >
              {video.resolutionLabel}
            </span>

            <span className="px-2.5 py-1 rounded-lg bg-zinc-900 text-zinc-300 border border-zinc-800 flex items-center gap-1.5 font-medium">
              <Monitor className="w-3.5 h-3.5 text-zinc-400" />
              {video.aspectRatioLabel}
            </span>

            {video.sizeFormatted && (
              <span className="px-2.5 py-1 rounded-lg bg-zinc-900 text-zinc-400 border border-zinc-800 flex items-center gap-1.5 font-mono text-[11px]">
                <HardDrive className="w-3 h-3 text-zinc-500" />
                {video.sizeFormatted}
              </span>
            )}

            {video.durationSeconds > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-zinc-900 text-zinc-400 border border-zinc-800 flex items-center gap-1.5 font-mono text-[11px]">
                <Clock className="w-3 h-3 text-zinc-500" />
                {video.durationFormatted}
              </span>
            )}

            <span className="px-2.5 py-1 rounded-lg bg-zinc-900 text-zinc-400 border border-zinc-800 flex items-center gap-1.5 font-mono text-[11px]">
              <Folder className="w-3 h-3 text-zinc-500" />
              {video.folderName}
            </span>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              onClick={() => onToggleFavorite(video.id)}
              className={`cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors ${
                isFavorite
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-amber-400 hover:bg-zinc-800'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current text-amber-400' : ''}`} />
              <span>{isFavorite ? 'Favoritado' : 'Favoritar'}</span>
            </button>

            <a
              href={downloadUrl}
              download={video.name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-md shadow-blue-600/20 transition-all"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar Original</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

export default VideoPlayerModal;
