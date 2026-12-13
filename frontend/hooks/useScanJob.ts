import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ScanJobInfo, type ScanStatusResponse } from '../services/api';

export function useScanJob(userId: string | null, onCompleted?: () => void) {
  const [status, setStatus] = useState<ScanStatusResponse>({
    activeJob: null,
    latestJob: null,
    syncState: null,
  });
  const [scanError, setScanError] = useState<string | null>(null);
  const prevActiveIdRef = useRef<string | null>(null);

  const fetchStatus = useCallback(async () => {
    if (!userId) return null;
    try {
      const res = await api.getScanStatus();
      setStatus(res);

      // Detect completion transition
      const wasActiveId = prevActiveIdRef.current;
      const nowActiveId = res.activeJob?.id ?? null;
      if (wasActiveId && !nowActiveId) {
        if (res.latestJob?.status === 'failed') {
          setScanError(res.latestJob.error_message || 'Falha na varredura do Google Drive');
        } else if (res.latestJob?.status === 'completed') {
          onCompleted?.();
        }
      }
      prevActiveIdRef.current = nowActiveId;
      return res;
    } catch {
      return null;
    }
  }, [userId, onCompleted]);

  // Initial check on login
  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Poll every 1500ms only while a job is active
  useEffect(() => {
    if (!status.activeJob) return;
    const interval = setInterval(() => {
      fetchStatus();
    }, 1500);
    return () => clearInterval(interval);
  }, [status.activeJob?.id, fetchStatus]);

  const start = useCallback(
    async (rootFolderId: string, rootFolderName = 'FUNDOS', forceFull = false): Promise<ScanJobInfo | null> => {
      setScanError(null);
      try {
        const job = await api.startScan(rootFolderId, rootFolderName, forceFull);
        prevActiveIdRef.current = job.id;
        setStatus((prev) => ({ ...prev, activeJob: job, latestJob: job }));
        return job;
      } catch (err: any) {
        setScanError(err?.message || 'Erro ao iniciar varredura');
        throw err;
      }
    },
    [],
  );

  const cancel = useCallback(async () => {
    await api.cancelScan();
    await fetchStatus();
  }, [fetchStatus]);

  const activeJob = status.activeJob;
  const isScanning = Boolean(activeJob);

  let statusMessage = '';
  if (activeJob) {
    const modeLabel = activeJob.mode === 'incremental' ? 'Sincronização incremental' : 'Varredura completa';
    statusMessage = `${modeLabel}: ${activeJob.phase} (${activeJob.folders_discovered} pastas, ${activeJob.videos_processed} itens)`;
  }

  return {
    isScanning,
    activeJob,
    latestJob: status.latestJob,
    syncState: status.syncState,
    scanError,
    statusMessage,
    start,
    cancel,
    refreshStatus: fetchStatus,
  };
}
