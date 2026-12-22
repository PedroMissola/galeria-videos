import React, { useEffect, useRef, useState } from 'react';
import { Play, ExternalLink, Download, Check, Copy, Star, Radio } from 'lucide-react';
import { DriveVideo } from '../../types';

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

interface VideoCardProps {
  video: DriveVideo;
  onPlay: (video: DriveVideo) => void;
  density: 'compact' | 'normal' | 'large';
  isFavorite: boolean;
  onToggleFavorite: (videoId: string, e: React.MouseEvent) => void;
  accessToken?: string | null;
  isInNdiPlaylist?: boolean;
  onToggleNdiPlaylist?: (video: DriveVideo) => void;
  thumbVersion?: number;
}

export const VideoCard: React.FC<VideoCardProps> = ({
  video,
  onPlay,
  density,
  isFavorite,
  onToggleFavorite,
  isInNdiPlaylist = false,
  onToggleNdiPlaylist,
  thumbVersion = 0,
}) => {
  const [copied, setCopied] = useState(false);
  const [thumbError, setThumbError] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (thumbVersion > 0) {
      setThumbError(false);
      setImageLoaded(false);
    }
  }, [thumbVersion]);

  const thumbWidth = density === 'large' ? 960 : 640;
  const optimizedThumb = !thumbError
    ? `/api/media/${encodeURIComponent(video.id)}/thumbnail?w=${thumbWidth}${thumbVersion > 0 ? `&v=${thumbVersion}` : ''}`
    : null;

  const handleCopyLink = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const link = getSafeDriveUrl(video.webViewLink, video.id);
    try {
      await navigator.clipboard?.writeText(link);
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    const a = document.createElement('a');
    a.href = `/api/media/${encodeURIComponent(video.id)}/download`;
    a.download = video.name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (document.body.contains(a)) document.body.removeChild(a);
    }, 1000);
  };

  const handleDriveView = (e: React.MouseEvent) => {
    e.stopPropagation();
    const link = getSafeDriveUrl(video.webViewLink, video.id);
    window.open(link, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Reproduzir ${video.cleanName || video.name}`}
      onClick={() => onPlay(video)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlay(video);
        }
      }}
      className="group cursor-pointer relative flex flex-col bg-neutral-950 border border-neutral-900 hover:border-neutral-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 rounded-xl overflow-hidden transition-colors"
    >
      {/* Thumbnail */}
      <div className="relative w-full overflow-hidden bg-black flex items-center justify-center aspect-video">
        {!imageLoaded && !thumbError && (
          <div className="absolute inset-0 bg-neutral-950 animate-pulse flex items-center justify-center">
            <div className="w-5 h-5 border-2 border-neutral-800 border-t-neutral-500 rounded-full animate-spin" />
          </div>
        )}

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
            className={`w-full h-full object-cover transition-transform duration-300 ${
              !imageLoaded ? 'opacity-0' : 'opacity-100 group-hover:scale-[1.03]'
            }`}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-neutral-950 text-neutral-700">
            <Play className="w-7 h-7" />
          </div>
        )}

        {/* Hover play overlay */}
        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
          <div className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </div>
        </div>

        {/* Format badge */}
        <div className="absolute top-2 left-2 z-10 pointer-events-none">
          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-black/75 text-neutral-200 border border-white/10">
            {video.formatoResolucao || video.resolutionLabel}
          </span>
        </div>

        {/* Quantidade de versões do mesmo vídeo */}
        {(video.versionsCount ?? 0) > 1 && (
          <div className="absolute bottom-2 left-2 z-10 pointer-events-none">
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/80 text-neutral-200 border border-white/10">
              {video.versionsCount} formatos
            </span>
          </div>
        )}

        {/* Top right quick actions: OBS & Favorite */}
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
          {onToggleNdiPlaylist && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleNdiPlaylist(video);
              }}
              title={isInNdiPlaylist ? 'Remover da fila OBS' : 'Adicionar à fila OBS'}
              aria-label={isInNdiPlaylist ? 'Remover da fila OBS' : 'Adicionar à fila OBS'}
              className={`cursor-pointer p-1.5 rounded-md transition-all ${
                isInNdiPlaylist
                  ? 'bg-white text-black'
                  : 'bg-black/70 text-neutral-300 hover:text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={(e) => onToggleFavorite(video.id, e)}
            title={isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
            aria-label={isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
            className={`cursor-pointer p-1.5 rounded-md transition-all ${
              isFavorite
                ? 'bg-white text-black'
                : 'bg-black/70 text-neutral-300 hover:text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Duration */}
        {video.durationSeconds > 0 && (
          <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-neutral-200 pointer-events-none">
            {video.durationFormatted}
          </div>
        )}
      </div>

      {/* Compact Info Footer */}
      <div className="p-2.5 space-y-1.5">
        <h3
          className="text-xs font-medium text-neutral-200 group-hover:text-white transition-colors truncate"
          title={video.name}
        >
          {video.cleanName || video.name}
        </h3>

        <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500">
          <span className="truncate">
            {video.mlFamily ? `${video.mlFamily} · ` : `${video.folderName} · `}
            {video.sizeFormatted}
          </span>

          <div className="flex items-center gap-0.5 shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={handleDownload}
              title="Baixar"
              aria-label="Baixar vídeo"
              className="cursor-pointer p-1 rounded text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              title={copied ? 'Link copiado' : 'Copiar link'}
              aria-label={copied ? 'Link copiado' : 'Copiar link'}
              className="cursor-pointer p-1 rounded text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleDriveView}
              title="Abrir no Drive"
              aria-label="Abrir no Drive"
              className="cursor-pointer p-1 rounded text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
