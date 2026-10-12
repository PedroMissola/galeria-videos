import React, { useState, useRef, useEffect } from 'react';
import { Play, ExternalLink, Download, Clock, HardDrive, Folder, Check, Copy, Star, Radio } from 'lucide-react';
import { DriveVideo } from '../types';
import { getOptimizedThumbnail, downloadOriginalLosslessFile } from '../services/drive';

interface VideoCardProps {
  video: DriveVideo;
  onPlay: (video: DriveVideo) => void;
  density: 'compact' | 'normal' | 'large';
  isFavorite: boolean;
  onToggleFavorite: (videoId: string, e: React.MouseEvent) => void;
  accessToken?: string | null;
  isInNdiPlaylist?: boolean;
  onToggleNdiPlaylist?: (video: DriveVideo) => void;
}

export const VideoCard: React.FC<VideoCardProps> = ({
  video,
  onPlay,
  density,
  isFavorite,
  onToggleFavorite,
  accessToken,
  isInNdiPlaylist = false,
  onToggleNdiPlaylist,
}) => {
  const [copied, setCopied] = useState(false);
  const [thumbError, setThumbError] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [showVideoPreview, setShowVideoPreview] = useState(false);
  const [isCardDownloading, setIsCardDownloading] = useState(false);

  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const optimizedThumb = !thumbError
    ? getOptimizedThumbnail(video.thumbnailLink, density === 'large' ? 1200 : 700)
    : null;

  // Debounced hover detection to avoid loading previews while rapidly scrolling
  const handleMouseEnter = () => {
    setIsHovered(true);
    hoverTimerRef.current = setTimeout(() => {
      setShowVideoPreview(true);
    }, 320);
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    setShowVideoPreview(false);
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const handleCopyLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    const link = video.webViewLink || `https://drive.google.com/file/d/${video.id}/view`;
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isCardDownloading) return;
    setIsCardDownloading(true);
    try {
      await downloadOriginalLosslessFile(video, accessToken);
    } catch (err) {
      console.warn('Erro ao baixar vídeo do card via API, tentando fallback direto:', err);
      window.open(`https://drive.usercontent.google.com/download?id=${video.id}&export=download&authuser=0`, '_blank');
    } finally {
      setIsCardDownloading(false);
    }
  };

  const handleDriveView = (e: React.MouseEvent) => {
    e.stopPropagation();
    const link = video.webViewLink || `https://drive.google.com/file/d/${video.id}/view`;
    window.open(link, '_blank');
  };

  // Badge styling based on Pipeline format / resolution
  const getBadgeStyle = () => {
    const fmt = (video.formatoResolucao || video.resolutionLabel || '').toUpperCase();
    if (fmt.includes('TRIPLE_ULTRAWIDE') || fmt.includes('TRIPLE')) {
      return 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30';
    }
    if (fmt.includes('SUPER_ULTRAWIDE') || fmt.includes('SUPER')) {
      return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30';
    }
    if (fmt.includes('ULTRAWIDE') || video.isUltrawide) {
      return 'bg-purple-500/20 text-purple-300 border-purple-500/30';
    }
    if (fmt === '4K' || video.is4K) {
      return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
    }
    if (fmt.startsWith('1080P') || video.is1080p) {
      return 'bg-blue-500/20 text-blue-300 border-blue-500/30';
    }
    if (video.isVertical) {
      return 'bg-rose-500/20 text-rose-300 border-rose-500/30';
    }
    return 'bg-zinc-800 text-zinc-300 border-zinc-700';
  };

  return (
    <div
      onClick={() => onPlay(video)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="group cursor-pointer relative flex flex-col bg-zinc-900/60 hover:bg-zinc-900/90 rounded-2xl border border-zinc-800/80 hover:border-zinc-700 overflow-hidden transition-all duration-200 hover:shadow-xl hover:shadow-blue-500/5 hover:-translate-y-0.5"
    >
      {/* Thumbnail & Video Preview Aspect Container */}
      <div
        className={`relative w-full overflow-hidden bg-zinc-950 flex items-center justify-center ${
          video.isUltrawide
            ? 'aspect-[21/9]'
            : video.isVertical
            ? 'aspect-[9/16]'
            : 'aspect-video'
        }`}
      >
        {/* Skeleton Shimmer while thumbnail is downloading */}
        {!imageLoaded && !thumbError && (
          <div className="absolute inset-0 bg-zinc-900 animate-pulse flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-zinc-800 border-t-zinc-600 rounded-full animate-spin" />
          </div>
        )}

        {/* Base Thumbnail */}
        {optimizedThumb ? (
          <img
            src={optimizedThumb}
            alt={video.name}
            onError={() => {
              setThumbError(true);
              setImageLoaded(true);
            }}
            onLoad={() => setImageLoaded(true)}
            loading="lazy"
            decoding="async"
            className={`w-full h-full object-cover transition-all duration-300 ${
              !imageLoaded ? 'opacity-0' : showVideoPreview ? 'opacity-0 scale-105' : 'opacity-100 group-hover:scale-105'
            }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-900/90 text-zinc-600 gap-2">
            <Play className="w-8 h-8 text-zinc-600" />
            <span className="text-[11px] font-mono text-zinc-500">Vídeo</span>
          </div>
        )}

        {/* Live Hover Video Preview Player */}
        {showVideoPreview && (
          <div className="absolute inset-0 w-full h-full bg-black flex items-center justify-center overflow-hidden animate-in fade-in duration-300">
            <iframe
              src={`https://drive.google.com/file/d/${video.id}/preview`}
              title={`Pré-visualização de ${video.name}`}
              className="w-full h-full pointer-events-none scale-105"
              allow="autoplay; fullscreen"
            />
          </div>
        )}

        {/* Hover preview badge */}
        {showVideoPreview && (
          <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-blue-600/90 backdrop-blur-md text-[10px] font-medium text-white flex items-center gap-1 shadow-md z-20 animate-in fade-in duration-150">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            <span>Pré-visualização</span>
          </div>
        )}

        {/* Favorite button on thumbnail */}
        {!showVideoPreview && (
          <button
            onClick={(e) => onToggleFavorite(video.id, e)}
            className={`cursor-pointer absolute top-2.5 right-2.5 z-20 p-1.5 rounded-lg backdrop-blur-md transition-all ${
              isFavorite
                ? 'bg-amber-500 text-zinc-950 shadow-md shadow-amber-500/30 opacity-100'
                : 'bg-black/60 text-zinc-300 hover:text-amber-300 hover:bg-black/80 opacity-0 group-hover:opacity-100'
            }`}
            title={isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
          >
            <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        )}

        {/* Default hover play button overlay when not in preview */}
        {!showVideoPreview && (
          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-[2px]">
            <div className="w-12 h-12 rounded-full bg-blue-600/90 text-white flex items-center justify-center shadow-lg shadow-black/50 transform group-hover:scale-110 transition-transform">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </div>
          </div>
        )}

        {/* Top badges: Format / Resolution & Aspect Ratio */}
        <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5 z-10 pointer-events-none">
          <span
            className={`text-[10px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded-md border backdrop-blur-md ${getBadgeStyle()}`}
          >
            {video.formatoResolucao || video.resolutionLabel}
          </span>
          {video.isUltrawide && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-purple-900/80 text-purple-200 border border-purple-500/40 backdrop-blur-md">
              21:9
            </span>
          )}
          {video.isVertical && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-rose-900/80 text-rose-200 border border-rose-500/40 backdrop-blur-md">
              9:16
            </span>
          )}
        </div>

        {/* Duration badge bottom right (hidden when video preview is active) */}
        {!showVideoPreview && video.durationSeconds > 0 && (
          <div className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[11px] font-mono text-zinc-200 flex items-center gap-1 border border-white/10 pointer-events-none">
            <Clock className="w-3 h-3 text-zinc-400" />
            <span>{video.durationFormatted}</span>
          </div>
        )}
      </div>

      {/* Card Info Details */}
      <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
        <div>
          {/* Subfolder location & Pipeline Project Name */}
          <div className="flex items-center justify-between gap-1.5 text-[11px] text-zinc-400 mb-1.5">
            <div className="flex items-center gap-1.5 truncate">
              <Folder className="w-3 h-3 text-blue-400 shrink-0" />
              <span className="truncate hover:text-zinc-300" title={video.folderPath}>
                {video.folderPath}
              </span>
            </div>
            {video.nomePrincipal && (
              <span className="shrink-0 px-1.5 py-0.2 rounded bg-zinc-800/90 text-[10px] text-blue-300 border border-zinc-700/60 font-medium">
                {video.nomePrincipal}
              </span>
            )}
          </div>

          {/* Title */}
          <h3
            className="text-xs md:text-sm font-medium text-zinc-100 group-hover:text-blue-400 transition-colors line-clamp-2 leading-snug"
            title={video.name}
          >
            {video.name}
          </h3>
        </div>

        {/* Bottom meta stats & quick actions */}
        <div className="pt-2 border-t border-zinc-800/80 flex items-center justify-between text-[11px] text-zinc-400">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <HardDrive className="w-3 h-3 text-zinc-500" />
              {video.sizeFormatted}
            </span>
            {video.width > 0 && video.height > 0 && (
              <span className="font-mono text-zinc-500 text-[10px]">
                {video.width}×{video.height}
              </span>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1">
            {onToggleNdiPlaylist && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleNdiPlaylist(video);
                }}
                title={isInNdiPlaylist ? 'Remover da Fila do Estúdio OBS' : 'Adicionar à Fila do Estúdio OBS'}
                className={`cursor-pointer p-1.5 rounded-md transition-colors ${
                  isInNdiPlaylist
                    ? 'text-emerald-400 bg-emerald-500/15 border border-emerald-500/30'
                    : 'text-zinc-400 hover:text-emerald-400 hover:bg-zinc-800'
                }`}
              >
                <Radio className={`w-3.5 h-3.5 ${isInNdiPlaylist ? 'animate-pulse text-emerald-400' : ''}`} />
              </button>
            )}
            <button
              onClick={(e) => onToggleFavorite(video.id, e)}
              title={isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
              className={`cursor-pointer p-1.5 rounded-md transition-colors ${
                isFavorite
                  ? 'text-amber-400 bg-amber-500/10'
                  : 'text-zinc-400 hover:text-amber-400 hover:bg-zinc-800'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>
            <button
              onClick={handleCopyLink}
              title={copied ? 'Link copiado!' : 'Copiar link do Google Drive'}
              className="cursor-pointer p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={handleDownload}
              disabled={isCardDownloading}
              title="Baixar vídeo original (sem compressão via API)"
              className="cursor-pointer p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-70"
            >
              {isCardDownloading ? (
                <div className="w-3.5 h-3.5 border-2 border-blue-400/30 border-t-blue-400 rounded-full animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              onClick={handleDriveView}
              title="Abrir no Google Drive"
              className="cursor-pointer p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
