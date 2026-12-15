import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  HardDrive,
  Menu,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Wifi,
  WifiOff,
  Image as ImageIcon,
  ShieldCheck,
} from 'lucide-react';
import {
  api,
  type BackgroundJobRecord,
  type BackgroundJobType,
  type JobsOverviewResponse,
  type WorkerPoolName,
} from '../../services/api';

interface SystemControlPanelProps {
  sseConnected: boolean;
  refreshSignal: number;
  onOpenMobileMenu?: () => void;
}

const JOB_LABELS: Record<string, string> = {
  'drive-sync': 'Sincronização Drive',
  'semantic-classify': 'Classificação Semântica',
  'thumb-warm': 'Aquecimento de Thumbnails',
  'fts-rebuild': 'Reindexação FTS5',
  'db-maintenance': 'Manutenção SQLite & Backup',
  'db-integrity': 'Auditoria de Integridade SQLite',
};

const POOL_META: Array<{
  key: WorkerPoolName;
  title: string;
  description: string;
}> = [
  {
    key: 'io',
    title: 'Pool I/O',
    description: 'Google Drive API & Thumbnails',
  },
  {
    key: 'cpu',
    title: 'Pool CPU',
    description: 'Worker Thread (Semântica & FTS)',
  },
  {
    key: 'db',
    title: 'Pool DB',
    description: 'Checkpoint WAL, Vacuum & Backup',
  },
];

function safeJsonParse(raw?: string | null): Record<string, any> | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function formatEpoch(sec?: number | null): string {
  if (!sec) return '—';
  const ms = sec > 1e12 ? sec : sec * 1000;
  return new Date(ms).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatJobSummary(job: BackgroundJobRecord): string {
  if (job.error_message) return job.error_message;
  const progress = safeJsonParse(job.progress_json);
  const result = safeJsonParse(job.result_json);
  const data = job.status === 'running' || job.status === 'queued' ? progress : result ?? progress;
  if (!data) return '—';

  const parts: string[] = [];
  if (data.phase) parts.push(String(data.phase));
  if (typeof data.processed === 'number') parts.push(`${data.processed} proc.`);
  if (typeof data.upserted === 'number') parts.push(`+${data.upserted}`);
  if (typeof data.deleted === 'number' && data.deleted > 0) parts.push(`-${data.deleted}`);
  if (typeof data.warmed === 'number') parts.push(`${data.warmed} thumbs`);
  if (typeof data.classified === 'number') parts.push(`${data.classified} classif.`);
  if (typeof data.walAfterMB === 'number') parts.push(`WAL ${data.walAfterMB} MB`);
  if (data.backupCreated) parts.push('backup OK');
  if (typeof data.ok === 'boolean' && data.quickCheck) {
    parts.push(data.ok ? 'Integridade OK' : 'Drift detectado');
  }
  return parts.length > 0 ? parts.join(' · ') : JSON.stringify(data).slice(0, 80);
}

function getStatusBadge(status: BackgroundJobRecord['status']): string {
  switch (status) {
    case 'running':
      return 'bg-white text-black font-medium';
    case 'queued':
      return 'bg-neutral-800 text-neutral-200 border border-neutral-700';
    case 'completed':
      return 'bg-neutral-900 text-neutral-300 border border-neutral-800';
    case 'failed':
      return 'bg-red-950/70 text-red-200 border border-red-800/70';
    case 'cancelled':
      return 'bg-neutral-950 text-neutral-500 border border-neutral-800';
    default:
      return 'bg-neutral-900 text-neutral-400';
  }
}

export const SystemControlPanel: React.FC<SystemControlPanelProps> = ({
  sseConnected,
  refreshSignal,
  onOpenMobileMenu,
}) => {
  const [overview, setOverview] = useState<JobsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const data = await api.getJobsOverview();
      setOverview(data);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Falha ao carregar telemetria.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Debounced reload when SSE signals job progress/status changes
  useEffect(() => {
    if (refreshSignal === 0) return;
    const timer = setTimeout(() => {
      loadOverview();
    }, 400);
    return () => clearTimeout(timer);
  }, [refreshSignal, loadOverview]);

  const handleTogglePool = async (pool: WorkerPoolName, paused: boolean) => {
    setBusyAction(`pool:${pool}`);
    setFeedback(null);
    try {
      if (paused) {
        await api.resumeJobPool(pool);
        setFeedback({ type: 'ok', text: `Pool ${pool.toUpperCase()} retomado.` });
      } else {
        await api.pauseJobPool(pool);
        setFeedback({ type: 'ok', text: `Pool ${pool.toUpperCase()} pausado.` });
      }
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Erro ao alterar estado do pool.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTrigger = async (type: BackgroundJobType) => {
    setBusyAction(`trigger:${type}`);
    setFeedback(null);
    try {
      await api.triggerJob(type);
      setFeedback({
        type: 'ok',
        text: `${JOB_LABELS[type] || type} enfileirado com prioridade alta.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || `Erro ao iniciar ${type}.` });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setBusyAction(`cancel:${jobId}`);
    setFeedback(null);
    try {
      await api.cancelJob(jobId);
      setFeedback({ type: 'ok', text: 'Solicitação de cancelamento enviada.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Erro ao cancelar tarefa.' });
    } finally {
      setBusyAction(null);
    }
  };

  const telemetry = overview?.telemetry;
  const rssPercent = telemetry ? Math.min(100, Math.round((telemetry.rssMB / 768) * 100)) : 0;
  const rssBarClass =
    (telemetry?.rssMB ?? 0) >= 640
      ? 'bg-red-500'
      : (telemetry?.rssMB ?? 0) >= 500
        ? 'bg-amber-400'
        : 'bg-white';

  return (
    <div className="max-w-[1600px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header */}
      <div className="bg-neutral-950 border border-neutral-900 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="Abrir menu"
              className="cursor-pointer lg:hidden p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white transition-colors"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <Activity className="w-4 h-4 text-neutral-300 shrink-0" />
          <div>
            <h2 className="text-sm font-medium text-white">Sistema e Workers</h2>
            <p className="text-[11px] text-neutral-500">
              Monitoramento de memória (768 MB), SQLite WAL e filas em segundo plano
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black border border-neutral-800 text-[11px] text-neutral-300">
            {sseConnected ? (
              <>
                <Wifi className="w-3 h-3 text-white" />
                <span>SSE ativo</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3 h-3 text-neutral-500" />
                <span>Reconectando SSE</span>
              </>
            )}
          </span>

          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-200 transition-colors disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'err'
              ? 'bg-red-950/60 border-red-800/70 text-red-200'
              : 'bg-neutral-950 border-neutral-800 text-neutral-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="cursor-pointer text-[11px] text-neutral-400 hover:text-white"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Telemetry Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Memória RSS</span>
            <Cpu className="w-3.5 h-3.5 text-neutral-500" />
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-lg font-semibold text-white font-mono">
              {telemetry ? `${telemetry.rssMB} MB` : '—'}
            </span>
            <span className="text-[11px] text-neutral-500 font-mono">/ 768 MB</span>
          </div>
          <div className="h-1.5 w-full bg-neutral-900 rounded-full overflow-hidden">
            <div className={`h-full ${rssBarClass} transition-all`} style={{ width: `${rssPercent}%` }} />
          </div>
          <p className="text-[11px] text-neutral-500 font-mono">
            Heap usado: {telemetry ? `${telemetry.heapUsedMB} MB` : '—'}
          </p>
        </div>

        <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>SQLite WAL</span>
            <Database className="w-3.5 h-3.5 text-neutral-500" />
          </div>
          <div className="text-lg font-semibold text-white font-mono">
            {telemetry ? `${telemetry.walSizeMB} MB` : '—'}
          </div>
          <p className="text-[11px] text-neutral-500">
            {(telemetry?.walSizeMB ?? 0) >= 2
              ? 'Checkpoint recomendado'
              : 'Journal WAL saudável'}
          </p>
        </div>

        <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Streams & Ociosidade</span>
            <HardDrive className="w-3.5 h-3.5 text-neutral-500" />
          </div>
          <div className="text-lg font-semibold text-white font-mono">
            {telemetry ? `${telemetry.activeMediaStreams} ativos` : '—'}
          </div>
          <p className="text-[11px] text-neutral-500 font-mono">
            Ocioso há {telemetry ? `${telemetry.idleSeconds}s` : '—'}
          </p>
        </div>

        <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>SSE & Drive Backoff</span>
            <Wifi className="w-3.5 h-3.5 text-neutral-500" />
          </div>
          <div className="text-lg font-semibold text-white font-mono">
            {overview?.sse ? `${overview.sse.userConnections} conexões` : '—'}
          </div>
          <p className="text-[11px] text-neutral-500 font-mono">
            {telemetry && telemetry.driveBackoffRemainingMs > 0
              ? `Backoff Drive: ${Math.ceil(telemetry.driveBackoffRemainingMs / 1000)}s`
              : `OBS Live: ${overview?.sse?.liveConnections ?? 0} clientes`}
          </p>
        </div>
      </div>

      {/* Worker Pools */}
      <section className="space-y-3">
        <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-500 px-1">
          Pools de Execução
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {POOL_META.map((meta) => {
            const poolState = overview?.pools?.[meta.key];
            const paused = Boolean(poolState?.paused);
            const isBusy = busyAction === `pool:${meta.key}`;
            return (
              <div
                key={meta.key}
                className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-white">{meta.title}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                        paused
                          ? 'bg-neutral-900 text-neutral-500 border border-neutral-800'
                          : 'bg-white text-black font-medium'
                      }`}
                    >
                      {paused ? 'Pausado' : 'Ativo'}
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500 truncate">{meta.description}</p>
                  <p className="text-[11px] font-mono text-neutral-400">
                    Em execução: {poolState ? `${poolState.running}/${poolState.limit}` : '—'}
                    {meta.key === 'cpu' && overview?.pools?.cpu?.workerThreadActive
                      ? ' · Worker ativo'
                      : ''}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={!poolState || isBusy}
                  onClick={() => handleTogglePool(meta.key, paused)}
                  className="cursor-pointer shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-200 transition-colors disabled:opacity-40"
                >
                  {paused ? (
                    <>
                      <Play className="w-3 h-3" />
                      <span>Retomar</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3 h-3" />
                      <span>Pausar</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Manual Triggers */}
      <section className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-500">
            Disparo Manual de Serviços
          </h3>
          <span className="text-[11px] text-neutral-500">Prioridade urgente</span>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busyAction === 'trigger:drive-sync'}
            onClick={() => handleTrigger('drive-sync')}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors disabled:opacity-40"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sincronizar Drive</span>
          </button>

          <button
            type="button"
            disabled={busyAction === 'trigger:semantic-classify'}
            onClick={() => handleTrigger('semantic-classify')}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-medium transition-colors disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Classificar Semântica</span>
          </button>

          <button
            type="button"
            disabled={busyAction === 'trigger:thumb-warm'}
            onClick={() => handleTrigger('thumb-warm')}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-medium transition-colors disabled:opacity-40"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Aquecer Thumbnails</span>
          </button>

          <button
            type="button"
            disabled={busyAction === 'trigger:db-maintenance'}
            onClick={() => handleTrigger('db-maintenance')}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-medium transition-colors disabled:opacity-40"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Manutenção do Banco</span>
          </button>

          <button
            type="button"
            disabled={busyAction === 'trigger:db-integrity'}
            onClick={() => handleTrigger('db-integrity')}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-medium transition-colors disabled:opacity-40"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Verificar Integridade</span>
          </button>
        </div>
      </section>

      {/* Enterprise SQLite In/Out & Health */}
      {overview?.database && (
        <section className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-500">
              Motor SQLite Enterprise (In/Out &amp; Estrutura)
            </h3>
            <span className="text-[11px] font-mono text-neutral-500">
              {overview.database.viewsCount} views · {overview.database.triggersCount} triggers ·{' '}
              {overview.database.indexesCount} índices
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-black border border-neutral-900 space-y-1">
              <span className="text-[11px] text-neutral-500">Leituras (OUT / readDb)</span>
              <div className="text-sm font-semibold text-white font-mono">
                {overview.database.io.totalReads} · {overview.database.io.avgReadMs} ms
              </div>
              <p className="text-[11px] text-neutral-500 font-mono">
                Slow (&gt;50ms): {overview.database.io.slowQueriesCount}
              </p>
            </div>

            <div className="p-3 rounded-lg bg-black border border-neutral-900 space-y-1">
              <span className="text-[11px] text-neutral-500">Escritas (IN / Queue)</span>
              <div className="text-sm font-semibold text-white font-mono">
                {overview.database.io.totalWrites} · {overview.database.io.avgWriteMs} ms
              </div>
              <p className="text-[11px] text-neutral-500 font-mono">
                Fila: {overview.database.io.writeQueueDepth} · Retries lock:{' '}
                {overview.database.io.busyRetries}
              </p>
            </div>

            <div className="p-3 rounded-lg bg-black border border-neutral-900 space-y-1">
              <span className="text-[11px] text-neutral-500">Armazenamento SQLite</span>
              <div className="text-sm font-semibold text-white font-mono">
                {overview.database.dbSizeMB} MB
              </div>
              <p className="text-[11px] text-neutral-500 font-mono">
                Páginas livres: {overview.database.freelistCount} · AutoVacuum:{' '}
                {overview.database.autoVacuumMode === 2 ? 'Incremental' : overview.database.autoVacuumMode}
              </p>
            </div>

            <div className="p-3 rounded-lg bg-black border border-neutral-900 space-y-1">
              <span className="text-[11px] text-neutral-500">Integridade &amp; Backup</span>
              <div className="text-sm font-semibold text-white font-mono">
                {overview.database.lastIntegrityCheck
                  ? overview.database.lastIntegrityCheck.ok
                    ? 'Integridade OK'
                    : 'Atenção'
                  : 'Pendente'}
              </div>
              <p className="text-[11px] text-neutral-500 font-mono truncate">
                {overview.database.lastBackup?.file
                  ? `Backup: ${overview.database.lastBackup.file}`
                  : 'Sem backup diário ainda'}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Active Jobs */}
      <section className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-500">
            Tarefas Ativas / Na Fila ({overview?.activeJobs?.length ?? 0})
          </h3>
        </div>

        {!overview?.activeJobs || overview.activeJobs.length === 0 ? (
          <p className="text-xs text-neutral-500 py-4 text-center">
            Nenhuma tarefa em execução ou aguardando na fila.
          </p>
        ) : (
          <div className="space-y-2">
            {overview.activeJobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-black border border-neutral-900"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-white">
                      {JOB_LABELS[job.type] || job.type}
                    </span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${getStatusBadge(job.status)}`}>
                      {job.status}
                    </span>
                    <span className="text-[10px] font-mono text-neutral-500">
                      pool:{job.pool} · tent.{job.attempts}/{job.max_attempts}
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-400 font-mono truncate">
                    {formatJobSummary(job)}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busyAction === `cancel:${job.id}`}
                  onClick={() => handleCancelJob(job.id)}
                  className="cursor-pointer self-start sm:self-center shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-300 hover:text-white transition-colors disabled:opacity-40"
                >
                  <Square className="w-3 h-3" />
                  <span>Cancelar</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent Jobs */}
      <section className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-3">
        <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-500">
          Histórico Recente
        </h3>

        {!overview?.recentJobs || overview.recentJobs.length === 0 ? (
          <p className="text-xs text-neutral-500 py-4 text-center">Nenhum registro recente.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-900 text-[11px] text-neutral-500">
                  <th className="py-2 pr-3 font-medium">Serviço</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Resumo</th>
                  <th className="py-2 font-medium text-right">Concluído</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-900/70">
                {overview.recentJobs.map((job) => (
                  <tr key={job.id} className="hover:bg-neutral-900/30">
                    <td className="py-2.5 pr-3 text-neutral-200 whitespace-nowrap">
                      {JOB_LABELS[job.type] || job.type}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${getStatusBadge(job.status)}`}>
                        {job.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-neutral-400 font-mono max-w-md truncate">
                      {formatJobSummary(job)}
                    </td>
                    <td className="py-2.5 text-neutral-500 font-mono text-right whitespace-nowrap">
                      {formatEpoch(job.finished_at ?? job.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default SystemControlPanel;
