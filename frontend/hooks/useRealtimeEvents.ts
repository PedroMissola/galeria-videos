import { useEffect, useRef, useState } from 'react';

export interface RealtimeHandlers {
  onJobProgress?: (payload: any) => void;
  onJobStatus?: (payload: any) => void;
  onCatalogDelta?: (payload: { version?: number; source?: string }) => void;
  onThumbnailReady?: (payload: { videoId: string; width: number }) => void;
}

export function useRealtimeEvents(userId: string | null, handlers: RealtimeHandlers) {
  const [isConnected, setIsConnected] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!userId || typeof EventSource === 'undefined') {
      setIsConnected(false);
      return;
    }

    const es = new EventSource('/api/events', { withCredentials: true });

    const onConnected = () => setIsConnected(true);
    const onError = () => setIsConnected(false);

    const onJobProgress = (e: MessageEvent) => {
      try {
        handlersRef.current.onJobProgress?.(JSON.parse(e.data));
      } catch {}
    };
    const onJobStatus = (e: MessageEvent) => {
      try {
        handlersRef.current.onJobStatus?.(JSON.parse(e.data));
      } catch {}
    };
    const onCatalogDelta = (e: MessageEvent) => {
      try {
        handlersRef.current.onCatalogDelta?.(JSON.parse(e.data));
      } catch {}
    };
    const onThumbnailReady = (e: MessageEvent) => {
      try {
        handlersRef.current.onThumbnailReady?.(JSON.parse(e.data));
      } catch {}
    };

    es.addEventListener('connected', onConnected);
    es.addEventListener('job:progress', onJobProgress);
    es.addEventListener('job:status', onJobStatus);
    es.addEventListener('catalog:delta', onCatalogDelta);
    es.addEventListener('thumbnail:ready', onThumbnailReady);
    es.onerror = onError;

    return () => {
      es.close();
      setIsConnected(false);
    };
  }, [userId]);

  return { isConnected };
}
