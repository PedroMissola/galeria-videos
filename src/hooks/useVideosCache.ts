import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { listAllSubfolders, fetchVideosFromFolders } from '../services/drive';
import type { DriveFolder, DriveVideo } from '../types';

export function useVideosCache(sub: string | null) {
  const [videos, setVideos] = useState<DriveVideo[]>([]);
  const [subfolders, setSubfolders] = useState<DriveFolder[]>([]);
  const [rootFolder, setRootFolder] = useState<DriveFolder | null>(null);
  const [lastSyncTime, setLastSyncTime] = useState<number | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isHydrating, setIsHydrating] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  // Hydrate from SQLite on login / page reload
  useEffect(() => {
    if (!sub) {
      setIsHydrating(false);
      return;
    }
    let cancelled = false;
    setIsHydrating(true);
    api.loadCache()
      .then((snap) => {
        if (cancelled || !snap) return;
        setVideos(snap.videos || []);
        setSubfolders(snap.subfolders || []);
        setRootFolder(snap.rootFolder || null);
        setLastSyncTime(snap.lastSyncTime || null);
      })
      .catch((e) => console.warn('[cache] Falha ao sincronizar com SQLite:', e))
      .finally(() => {
        if (!cancelled) setIsHydrating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sub]);

  // Scan folder (delegated to backend by default with fallback to client)
  const scan = useCallback(async (folder: DriveFolder, token?: string, delegateToBackend = true) => {
    setIsScanning(true);
    setScanError(null);
    try {
      if (delegateToBackend) {
        setStatusMessage(`Escaneando pasta "${folder.name}" com workers no servidor...`);
        await api.scanDrive(folder.id);
        setStatusMessage('Atualizando catálogo...');
        const snap = await api.loadCache();
        if (snap) {
          setVideos(snap.videos);
          setSubfolders(snap.subfolders);
          setRootFolder(snap.rootFolder);
          setLastSyncTime(snap.lastSyncTime || Date.now());
        }
      } else if (token) {
        setStatusMessage(`Mapeando subpastas em "${folder.name}"...`);
        const folderMap = await listAllSubfolders(
          token,
          folder.id,
          folder.name,
          (c) => setStatusMessage(`Varrendo subpastas... (${c})`),
        );
        const folderList = Array.from(folderMap.values());
        setSubfolders(folderList);

        setStatusMessage(`Buscando vídeos em ${folderMap.size} pastas...`);
        const vids = await fetchVideosFromFolders(
          token,
          folderMap,
          (c) => setStatusMessage(`Carregando vídeos... (${c})`),
        );

        setVideos(vids);
        setRootFolder(folder);
        setLastSyncTime(Date.now());

        // Persist snapshot to SQLite backend
        await api.saveCache({ rootFolder: folder, subfolders: folderList, videos: vids });
      }
    } catch (e) {
      setScanError((e as Error).message);
    } finally {
      setIsScanning(false);
      setStatusMessage('');
    }
  }, []);

  const reload = useCallback(async () => {
    const snap = await api.loadCache();
    if (snap) {
      setVideos(snap.videos);
      setSubfolders(snap.subfolders);
      setRootFolder(snap.rootFolder);
      setLastSyncTime(snap.lastSyncTime);
    }
  }, []);

  return {
    videos,
    subfolders,
    rootFolder,
    lastSyncTime,
    isScanning,
    isHydrating,
    scanError,
    statusMessage,
    scan,
    reload,
    setRootFolder,
  };
}