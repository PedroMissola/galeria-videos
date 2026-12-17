import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { saveNdiPlaylist, loadNdiPlaylist } from '../services/ndiBroadcast';
import type { DriveVideo } from '../types';

export function useNdiPlaylist(sub: string | null) {
  const [playlist, setPlaylist] = useState<DriveVideo[]>([]);
  const playlistRef = useRef<DriveVideo[]>([]);

  useEffect(() => {
    if (!sub) {
      playlistRef.current = [];
      setPlaylist([]);
      return;
    }

    let cancelled = false;
    // Check user-scoped local mirror initially for quick hydration
    const local = loadNdiPlaylist(sub);
    if (local && local.length > 0) {
      playlistRef.current = local;
      setPlaylist(local);
    }

    api
      .getPlaylist()
      .then((serverList) => {
        if (cancelled) return;
        if (Array.isArray(serverList)) {
          playlistRef.current = serverList;
          setPlaylist(serverList);
          saveNdiPlaylist(serverList, sub);
        }
      })
      .catch((err) => console.warn('Erro ao carregar playlist NDI do servidor:', err));

    return () => {
      cancelled = true;
    };
  }, [sub]);

  const update = useCallback(
    (next: DriveVideo[]) => {
      playlistRef.current = next;
      setPlaylist(next);
      saveNdiPlaylist(next, sub);
      api.setPlaylist(next.map((v) => v.id)).catch(console.warn);
    },
    [sub],
  );

  const toggle = useCallback(
    (video: DriveVideo) => {
      const prev = playlistRef.current;
      const exists = prev.some((v) => v.id === video.id);
      const next = exists ? prev.filter((v) => v.id !== video.id) : [...prev, video];
      playlistRef.current = next;
      setPlaylist(next);
      saveNdiPlaylist(next, sub);
      api.setPlaylist(next.map((v) => v.id)).catch(console.warn);
    },
    [sub],
  );

  return { playlist, update, toggle };
}
