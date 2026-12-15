import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ScanJobInfo, type ScanStatusResponse } from '../services/api';

export function useScanJob(
  userId: string | null,
  onCompleted?: () => void,
  isSseConnected = false,
) {
  const [status, setStatus] = useState<ScanStatusResponse>({
    activeJob: null,
    latestJob: null,
    syncState: null,
  });
  const [scanError, setScanError] = useState<string | null>(null);
  const prevActiveIdRef = useRef<string | null>(null);

  const applyJobSnapshot = useCallback(
    (job: ScanJobInfo | null | undefined) => {
      if (!job) return;
      const isActive = job.status === 'queued' || job.status === 'running';
      setStatus((prev) => ({
        ...prev,
        activeJob: isActive ? job : null,
        latestJob: job,
      }));

      const wasActiveId = prevActiveIdRef.current;
      const nowActiveId = isActive ? job.id : null;
      if (wasActiveId && !nowActiveId) {
        if (job.status === 'failed') {
          setScanError(job.error_message || 'Falha na varredura do Google Drive');
        } else if (job.status === 'completed') {
          onCompleted?.();
        }
      }
      prevActiveIdRef.current = nowActiveId;
    },
    [onCompleted],
  );

  const fetchStatus = useCallback(async () => {
    if (!userId) return null;
    try {
      const res = await api.getScanStatus();
      setStatus(res);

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

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Fallback polling only when SSE is disconnected while a job is active
  useEffect(() => {
    if (!status.activeJob || isSseConnected) return;
    const interval = setInterval(() => {
      fetchStatus();
    }, 3000);
    return () => clearInterval(interval);
  }, [status.activeJob?.id, isSseConnected, fetchStatus]);

  const handleRealtimeProgress = useCallback(
    (payload: { scanJob?: ScanJobInfo }) => {
      if (payload?.scanJob) {
        applyJobSnapshot(payload.scanJob);
      }
    },
    [applyJobSnapshot],
  );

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
    handleRealtimeProgress,
  };
}
