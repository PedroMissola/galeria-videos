import React, { useEffect, useRef, useState } from 'react';
import {
  type StudioVideoConfig,
  DEFAULT_STUDIO_CONFIG,
  configToCssFilter,
  configToObjectFit,
} from '../services/studioConfig';

interface LiveState {
  channel: string;
  videoId: string | null;
  name?: string;
  mediaUrl: string | null;
  currentTime: number;
  isPlaying: boolean;
  isMuted: boolean;
  volume: number;
  isLooping: boolean;
  videoConfig?: StudioVideoConfig | null;
  tokenValid?: boolean;
}

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LiveView() {
  // Extract channel and revocable key (?k=...) from URL
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const channel = pathParts[1] || '';
  const channelKey = new URLSearchParams(window.location.search).get('k') || '';

  const [state, setState] = useState<LiveState | null>(null);
  const [lastPing, setLastPing] = useState<number>(Date.now());
  const [showHud, setShowHud] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [currentVideoTime, setCurrentVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastVideoIdRef = useRef<string | null>(null);

  const activeConfig: StudioVideoConfig = state?.videoConfig ?? DEFAULT_STUDIO_CONFIG;

  // Keyboard shortcut to toggle diagnostic HUD (press H or ?)
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'h' || e.key === '?') {
        setShowHud((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // Poll live state from backend every 1000ms
  useEffect(() => {
    if (!channel) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const keyQuery = channelKey ? `?k=${encodeURIComponent(channelKey)}` : '';
        const res = await fetch(`/api/live/${encodeURIComponent(channel)}${keyQuery}`);
        if (!res.ok) return;
        const data: LiveState = await res.json();
        if (!cancelled) {
          setState(data);
          setLastPing(Date.now());
        }
      } catch (err) {
        // Network drop or offline: ignore and retry next second
      }
    };

    poll();
    const interval = setInterval(poll, 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [channel, channelKey]);

  // Synchronize playback state, styles, and configs with video element
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !state) return;

    // Audio & playback rate configs
    const targetMuted = activeConfig.isMuted ?? state.isMuted;
    const targetVolume = activeConfig.volume !== undefined ? activeConfig.volume : state.volume;
    v.muted = targetMuted;
    v.volume = Math.max(0, Math.min(1, targetVolume));
    v.loop = activeConfig.loopMode === 'single' || state.isLooping;

    if (activeConfig.playbackRate && activeConfig.playbackRate > 0) {
      v.playbackRate = activeConfig.playbackRate;
    }
    if ('preservesPitch' in v) {
      v.preservesPitch = activeConfig.preservePitch;
    }

    // Check if video file has changed
    if (state.videoId && state.videoId !== lastVideoIdRef.current && state.mediaUrl) {
      lastVideoIdRef.current = state.videoId;
      v.src = `${state.mediaUrl}?v=${state.videoId}`;
      v.load();
      if (state.isPlaying) {
        v.play().catch(() => {
          setAudioBlocked(true);
        });
      }
      return;
    }

    // Play/Pause control
    if (state.isPlaying && v.paused) {
      v.play()
        .then(() => setAudioBlocked(false))
        .catch(() => {
          setAudioBlocked(true);
          v.muted = true;
          v.play().catch(() => {});
        });
    } else if (!state.isPlaying && !v.paused) {
      v.pause();
    }

    // Drift correction: sync time if difference is greater than 3.5 seconds
    if (state.currentTime > 0 && Math.abs(v.currentTime - state.currentTime) > 3.5) {
      v.currentTime = state.currentTime;
    }
  }, [state, activeConfig]);

  const handleUnmute = () => {
    const v = videoRef.current;
    if (v) {
      v.muted = false;
      v.play().catch(() => {});
      setAudioBlocked(false);
    }
  };

  const videoStyle: React.CSSProperties = {
    ...configToObjectFit(activeConfig),
    filter: configToCssFilter(activeConfig),
    imageRendering: activeConfig.imageRendering,
    transform: `scale(${activeConfig.zoom}) translate(${activeConfig.offsetX}px, ${activeConfig.offsetY}px)`,
    padding: activeConfig.padding > 0 ? `${activeConfig.padding}px` : undefined,
    transition: `opacity ${activeConfig.transitionDurationMs}ms ease-in-out`,
    backgroundColor: activeConfig.backgroundColor || '#000000',
  };

  if (!channel) {
    return (
      <div className="w-screen h-screen bg-black flex flex-col items-center justify-center text-zinc-600 font-mono text-xs gap-2 select-none">
        <p>ERRO: CANAL NÃO ESPECIFICADO NA URL</p>
        <p className="text-zinc-700">Use o formato: /live/seu-codigo-do-canal</p>
      </div>
    );
  }

  if (!state?.mediaUrl || !state.videoId) {
    return (
      <div
        className="w-screen h-screen flex flex-col items-center justify-center text-zinc-700 font-mono text-xs gap-3 select-none"
        style={{ backgroundColor: activeConfig.backgroundColor || '#000000' }}
      >
        <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/40 animate-ping" />
        <p className="tracking-widest text-zinc-500">AGUARDANDO TRANSMISSÃO NO ESTÚDIO...</p>
        <p className="text-[10px] text-zinc-800">Canal: {channel}</p>
      </div>
    );
  }

  return (
    <div
      className="relative w-screen h-screen m-0 p-0 overflow-hidden select-none flex items-center justify-center"
      style={{ backgroundColor: activeConfig.backgroundColor || '#000000' }}
    >
      <div
        className="relative overflow-hidden flex items-center justify-center"
        style={{
          aspectRatio: `${activeConfig.outputWidth} / ${activeConfig.outputHeight}`,
          width: '100%',
          height: '100%',
          maxWidth: `calc(100vh * ${activeConfig.outputWidth} / ${activeConfig.outputHeight})`,
          maxHeight: `calc(100vw * ${activeConfig.outputHeight} / ${activeConfig.outputWidth})`,
          backgroundColor: activeConfig.backgroundColor || '#000000',
        }}
      >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        preload="auto"
        className="w-full h-full"
        style={videoStyle}
        onTimeUpdate={(e) => {
          const target = e.currentTarget;
          setCurrentVideoTime(target.currentTime);
          if (target.duration && !isNaN(target.duration)) {
            setVideoDuration(target.duration);
          }
        }}
        onEnded={() => {
          if (activeConfig.loopMode === 'none' && videoRef.current) {
            videoRef.current.pause();
          }
        }}
      />

      {/* ═══════ OVERLAYS & GUIAS ═══════ */}

      {/* Safe Area Guides */}
      {activeConfig.showSafeArea && (
        <div className="absolute inset-0 pointer-events-none z-30 flex items-center justify-center">
          {/* Action Safe (93%) */}
          <div className="w-[93%] h-[93%] border border-cyan-400/40 absolute flex items-center justify-center">
            <span className="absolute top-1 left-2 text-[9px] font-mono text-cyan-400/60 uppercase">
              Action Safe (93%)
            </span>
          </div>
          {/* Title Safe (90%) */}
          <div className="w-[90%] h-[90%] border border-yellow-400/50 border-dashed absolute flex items-center justify-center">
            <span className="absolute top-1 left-2 text-[9px] font-mono text-yellow-400/70 uppercase">
              Title Safe (90%)
            </span>
            {/* Center Crosshair */}
            <div className="w-4 h-0.5 bg-yellow-400/60 absolute" />
            <div className="h-4 w-0.5 bg-yellow-400/60 absolute" />
          </div>
        </div>
      )}

      {/* Rule of Thirds Grid */}
      {activeConfig.showGrid && (
        <div className="absolute inset-0 pointer-events-none z-30 grid grid-cols-3 grid-rows-3">
          <div className="border-r border-b border-white/20" />
          <div className="border-r border-b border-white/20" />
          <div className="border-b border-white/20" />
          <div className="border-r border-b border-white/20" />
          <div className="border-r border-b border-white/20" />
          <div className="border-b border-white/20" />
          <div className="border-r border-white/20" />
          <div className="border-r border-white/20" />
          <div />
        </div>
      )}

      {/* Timecode Overlay */}
      {activeConfig.showTimecode && (
        <div className="absolute bottom-6 right-6 z-40 pointer-events-none bg-black/80 backdrop-blur-md px-3 py-1.5 rounded-lg border border-white/20 text-xs font-mono text-white shadow-lg">
          {formatTime(currentVideoTime)} / {formatTime(videoDuration)}
        </div>
      )}

      {/* Title Tag Overlay */}
      {activeConfig.showTitle && state.name && (
        <div className="absolute top-6 left-6 z-40 pointer-events-none bg-black/75 backdrop-blur-md px-3 py-1.5 rounded-lg border border-white/15 text-xs font-medium text-white shadow-lg max-w-md truncate">
          🎬 {state.name}
        </div>
      )}
      </div>

      {/* Browser audio autoplay unlock banner */}
      {audioBlocked && (
        <button
          onClick={handleUnmute}
          className="cursor-pointer absolute top-4 right-4 z-50 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-medium backdrop-blur-sm transition-all"
        >
          🔊 Clique para ativar áudio
        </button>
      )}

      {/* Diagnostic HUD (Press H to toggle) */}
      {showHud && (
        <div className="absolute top-4 left-4 z-50 bg-black/85 border border-zinc-800 rounded-xl p-3.5 text-[11px] font-mono text-zinc-400 backdrop-blur-md max-w-sm pointer-events-none shadow-2xl">
          <div className="flex items-center gap-2 mb-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-semibold text-zinc-100">OBS BROWSER SOURCE FEED</span>
          </div>
          <div className="space-y-1 text-zinc-400">
            <p>Canal: <span className="text-zinc-200">{channel}</span></p>
            <p>Vídeo: <span className="text-zinc-200 truncate">{state.name || state.videoId}</span></p>
            <p>Preset: <span className="text-blue-300">{activeConfig.presetName || 'Custom'}</span></p>
            <p>Resolução: <span className="text-zinc-200">{activeConfig.outputWidth}×{activeConfig.outputHeight}</span></p>
            <p>Status: <span className="text-emerald-400">{state.isPlaying ? 'REPRODUZINDO' : 'PAUSADO'}</span></p>
            <p>Tempo: {formatTime(videoRef.current?.currentTime || 0)} / {formatTime(state.currentTime)}</p>
            <p>Velocidade: {activeConfig.playbackRate}×</p>
            <p>Ping: {Date.now() - lastPing}ms</p>
          </div>
          <p className="text-[9px] text-zinc-600 mt-2 border-t border-zinc-800 pt-1">
            Pressione [H] para ocultar o diagnóstico
          </p>
        </div>
      )}
    </div>
  );
}

export default LiveView;
