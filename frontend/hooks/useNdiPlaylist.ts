import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { saveNdiPlaylist, loadNdiPlaylist } from '../services/ndiBroadcast';
import type { DriveVideo } from '../types';

export function useNdiPlaylist(sub: string | null) {
  const [playlist, setPlaylist] = useState<DriveVideo[]>([]);

  useEffect(() => {
    // Check local mirror initially for quick hydration
    const local = loadNdiPlaylist();
    if (local && local.length > 0) {
      setPlaylist(local);
    }

    if (!sub) return;
    api.getPlaylist()
      .then((serverList) => {
        if (serverList && serverList.length > 0) {
          setPlaylist(serverList);
          saveNdiPlaylist(serverList);
        }
      })
      .catch((err) => console.warn('Erro ao carregar playlist NDI do servidor:', err));
  }, [sub]);

  const update = useCallback((next: DriveVideo[]) => {
    setPlaylist(next);
    saveNdiPlaylist(next); // local mirror for broadcast
    api.setPlaylist(next.map((v) => v.id)).catch(console.warn); // durable in SQLite
  }, []);

  const toggle = useCallback((video: DriveVideo) => {
    setPlaylist((prev) => {
      const exists = prev.some((v) => v.id === video.id);
      const next = exists ? prev.filter((v) => v.id !== video.id) : [...prev, video];
      saveNdiPlaylist(next);
      api.setPlaylist(next.map((v) => v.id)).catch(console.warn);
      return next;
    });
  }, []);

  return { playlist, update, toggle };
}