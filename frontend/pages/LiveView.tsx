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
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const channel = pathParts[1] || '';
  const channelKey = new URLSearchParams(window.location.search).get('k') || '';

  const [state, setState] = useState<LiveState | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [lastPing, setLastPing] = useState<number>(Date.now());
  const [showHud, setShowHud] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [currentVideoTime, setCurrentVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastVideoIdRef = useRef<string | null>(null);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeConfig: StudioVideoConfig = state?.videoConfig ?? DEFAULT_STUDIO_CONFIG;

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'h' || e.key === '?') {
        setShowHud((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // Reconexão automática com espera progressiva quando o stream cai ou para de receber dados
  const scheduleReconnect = () => {
    if (retryTimerRef.current) return;
    const attempt = retryCountRef.current;
    const delayMs = Math.min(15000, 2000 * Math.pow(2, attempt));
    retryCountRef.current = attempt + 1;
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      const el = videoRef.current;
      if (!el || !el.src) return;
      el.src = el.src;
      el.load();
      if (state?.isPlaying) {
        el.play().catch(() => {});
      }
    }, delayMs);
  };

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!channel) return;
    let cancelled = false;
    let sseConnected = false;
    let terminalError = false;
    setChannelError(null);

    const keyQuery = channelKey ? `?k=${encodeURIComponent(channelKey)}` : '';
    let es: EventSource | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;

    const stopStreaming = () => {
      terminalError = true;
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
      es?.close();
    };

    const fetchState = async () => {
      if (terminalError) return;
      try {
        const res = await fetch(`/api/live/${encodeURIComponent(channel)}${keyQuery}`);
        if (res.status === 403 || res.status === 404) {
          const errBody = await res.json().catch(() => ({}));
          if (!cancelled) {
            setChannelError(
              errBody?.error ||
                (res.status === 403
                  ? 'Acesso ao canal revogado ou chave inválida.'
                  : 'Canal de transmissão não encontrado.'),
            );
          }
          stopStreaming();
          return;
        }
        if (!res.ok) return;
        const data: LiveState = await res.json();
        if (!cancelled) {
          setChannelError(null);
          setState(data);
          setLastPing(Date.now());
        }
      } catch {
        // Retry next interval
      }
    };

    fetchState();

    if (typeof EventSource !== 'undefined') {
      es = new EventSource(`/api/live/${encodeURIComponent(channel)}/events${keyQuery}`);
      es.addEventListener('connected', () => {
        sseConnected = true;
      });
      es.addEventListener('live:state', (e: MessageEvent) => {
        try {
          const data: LiveState = JSON.parse(e.data);
          if (!cancelled) {
            setState(data);
            setLastPing(Date.now());
          }
        } catch {}
      });
      es.addEventListener('live:revoked', () => {
        if (!cancelled) {
          setChannelError('Acesso ao canal revogado.');
        }
        stopStreaming();
      });
      es.onerror = () => {
        sseConnected = false;
      };
    }

    // Lightweight fallback poll only if SSE drops and no terminal 403/404 occurred
    interval = setInterval(() => {
      if (!sseConnected && !terminalError) {
        fetchState();
      }
    }, 5000);

    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
      es?.close();
    };
  }, [channel, channelKey]);

  useEffect(() => {
    if (!state?.videoId || !state?.mediaUrl) {
      lastVideoIdRef.current = null;
      return;
    }
    const v = videoRef.current;
    if (!v) return;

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

    if (state.videoId && state.videoId !== lastVideoIdRef.current && state.mediaUrl) {
      lastVideoIdRef.current = state.videoId;
      retryCountRef.current = 0;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const mediaUrlObj = new URL(state.mediaUrl, window.location.origin);
      mediaUrlObj.searchParams.set('v', state.videoId);
      v.src =
        mediaUrlObj.origin === window.location.origin
          ? `${mediaUrlObj.pathname}${mediaUrlObj.search}`
          : mediaUrlObj.toString();
      v.load();
      if (state.isPlaying) {
        v.play().catch(() => {
          setAudioBlocked(true);
        });
      }
      return;
    }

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

  const safeWidth = Math.max(160, Number(activeConfig.outputWidth) || 1920);
  const safeHeight = Math.max(160, Number(activeConfig.outputHeight) || 1080);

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
      <div className="w-screen h-screen bg-black flex flex-col items-center justify-center text-neutral-500 font-mono text-xs gap-2 select-none">
        <p>CANAL NÃO ESPECIFICADO</p>
      </div>
    );
  }

  if (channelError) {
    return (
      <div className="w-screen h-screen bg-black flex flex-col items-center justify-center text-neutral-400 font-mono text-xs gap-2 select-none px-4 text-center">
        <p className="tracking-wider uppercase text-neutral-300">{channelError}</p>
      </div>
    );
  }

  if (!state?.mediaUrl || !state.videoId) {
    return (
      <div
        className="w-screen h-screen flex flex-col items-center justify-center text-neutral-500 font-mono text-xs gap-3 select-none"
        style={{ backgroundColor: activeConfig.backgroundColor || '#000000' }}
      >
        <div className="w-2 h-2 rounded-full bg-white/40 animate-ping" />
        <p className="tracking-widest text-neutral-400">AGUARDANDO TRANSMISSÃO...</p>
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
          aspectRatio: `${safeWidth} / ${safeHeight}`,
          width: '100%',
          height: '100%',
          maxWidth: `calc(100vh * ${safeWidth} / ${safeHeight})`,
          maxHeight: `calc(100vw * ${safeHeight} / ${safeWidth})`,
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
          onPlaying={() => {
            retryCountRef.current = 0;
            if (retryTimerRef.current) {
              clearTimeout(retryTimerRef.current);
              retryTimerRef.current = null;
            }
          }}
          onError={() => scheduleReconnect()}
          onStalled={() => scheduleReconnect()}
        />

        {/* Safe Area Guides */}
        {activeConfig.showSafeArea && (
          <div className="absolute inset-0 pointer-events-none z-30 flex items-center justify-center">
            <div className="w-[93%] h-[93%] border border-white/40 border-dashed absolute" />
            <div className="w-[90%] h-[90%] border border-white/50 border-dashed absolute flex items-center justify-center">
              <div className="w-4 h-0.5 bg-white/60 absolute" />
              <div className="h-4 w-0.5 bg-white/60 absolute" />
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
          <div className="absolute bottom-6 right-6 z-40 pointer-events-none bg-black/80 px-3 py-1.5 rounded-lg border border-white/20 text-xs font-mono text-white">
            {formatTime(currentVideoTime)} / {formatTime(videoDuration)}
          </div>
        )}

        {/* Title Tag Overlay */}
        {activeConfig.showTitle && state.name && (
          <div className="absolute top-6 left-6 z-40 pointer-events-none bg-black/80 px-3 py-1.5 rounded-lg border border-white/15 text-xs font-medium text-white max-w-md truncate">
            {state.name}
          </div>
        )}
      </div>

      {/* Audio autoplay unlock */}
      {audioBlocked && (
        <button
          type="button"
          onClick={handleUnmute}
          className="cursor-pointer absolute top-4 right-4 z-50 px-3 py-1.5 rounded-lg bg-black/80 hover:bg-neutral-900 border border-white/30 text-white text-xs font-medium backdrop-blur-sm transition-colors"
        >
          Ativar áudio
        </button>
      )}

      {/* Diagnostic HUD (Press H to toggle) */}
      {showHud && (
        <div className="absolute top-4 left-4 z-50 bg-black/85 border border-neutral-800 rounded-xl p-3.5 text-[11px] font-mono text-neutral-400 backdrop-blur-md max-w-sm pointer-events-none">
          <div className="flex items-center gap-2 mb-2">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            <span className="font-semibold text-white">OBS BROWSER SOURCE</span>
          </div>
          <div className="space-y-1 text-neutral-400">
            <p>Canal: <span className="text-neutral-200">{channel}</span></p>
            <p>Vídeo: <span className="text-neutral-200 truncate">{state.name || state.videoId}</span></p>
            <p>Resolução: <span className="text-neutral-200">{activeConfig.outputWidth}×{activeConfig.outputHeight}</span></p>
            <p>Status: <span className="text-white">{state.isPlaying ? 'REPRODUZINDO' : 'PAUSADO'}</span></p>
            <p>Tempo: {formatTime(videoRef.current?.currentTime || 0)} / {formatTime(state.currentTime)}</p>
            <p>Velocidade: {activeConfig.playbackRate}×</p>
            <p>Ping: {Date.now() - lastPing}ms</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default LiveView;
