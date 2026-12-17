import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  Copy,
  ExternalLink,
  Film,
  HardDrive,
  Menu,
  Play,
  RefreshCw,
  Clock,
} from 'lucide-react';
import { api, type CatalogStats, type DuplicateGroup } from '../../services/api';
import type { DriveVideo, ResolutionCategory } from '../../types';

interface AnalyticsPanelProps {
  onPlayVideo: (video: DriveVideo) => void;
  onFilterByTag: (tag: string) => void;
  onFilterByFormat: (format: ResolutionCategory) => void;
  onOpenMobileMenu?: () => void;
}

type AnalyticsSubTab = 'overview' | 'duplicates' | 'timeline';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

function mapPipelineFormatToFilter(raw: string): ResolutionCategory | null {
  const upper = raw.toUpperCase();
  if (upper === '4K') return '4K';
  if (upper === '1440P' || upper === '2K') return '1440P';
  if (upper === '1080P') return '1080P';
  if (upper === '720P') return '720P';
  if (upper === 'ULTRAWIDE') return 'ULTRAWIDE';
  if (upper === 'SUPER_ULTRAWIDE') return 'SUPER_ULTRAWIDE';
  if (upper === 'TRIPLE_ULTRAWIDE') return 'TRIPLE_ULTRAWIDE';
  if (upper === 'VERTICAL' || upper === '9:16') return '9:16';
  if (upper === 'SQUARE' || upper === '1:1') return '1:1';
  if (upper === '4:3') return '4:3';
  if (upper === 'CORRUPTED') return 'CORRUPTED';
  return null;
}

export const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({
  onPlayVideo,
  onFilterByTag,
  onFilterByFormat,
  onOpenMobileMenu,
}) => {
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('overview');
  const [stats, setStats] = useState<CatalogStats | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [timeline, setTimeline] = useState<Array<{ date: string; count: number }>>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [s, d, t] = await Promise.all([
        api.getStats(),
        api.getDuplicates(),
        api.getTimeline(),
      ]);
      setStats(s);
      setDuplicates(d);
      setTimeline(t);
    } catch (err) {
      console.warn('Falha ao carregar analytics:', err);
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const totalWastedBytes = useMemo(
    () => duplicates.reduce((acc, g) => acc + (g.wastedBytes || 0), 0),
    [duplicates],
  );

  const formatEntries = useMemo(() => {
    const source = stats?.pipelineFormats ?? {};
    return Object.entries(source).sort((a, b) => b[1] - a[1]);
  }, [stats]);

  const maxTimelineCount = useMemo(
    () => Math.max(1, ...timeline.map((item) => item.count)),
    [timeline],
  );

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
          <BarChart3 className="w-4 h-4 text-neutral-300 shrink-0" />
          <div>
            <h2 className="text-sm font-medium text-white">Análises do Catálogo</h2>
            <p className="text-[11px] text-neutral-500">
              Estatísticas, formatos, detecção de duplicatas e linha do tempo
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 bg-black border border-neutral-900 rounded-lg p-1">
            {(
              [
                { id: 'overview', label: 'Resumo' },
                { id: 'duplicates', label: `Duplicatas (${duplicates.length})` },
                { id: 'timeline', label: 'Timeline' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`cursor-pointer px-2.5 py-1 rounded-md text-xs transition-colors ${
                  subTab === tab.id
                    ? 'bg-white text-black font-medium'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-200 transition-colors disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Atualizar</span>
          </button>
        </div>
      </div>

      {loading && !stats ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-neutral-950 border border-neutral-900 animate-pulse"
            />
          ))}
        </div>
      ) : subTab === 'overview' ? (
        <div className="space-y-6">
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-neutral-400">
                <span>Total de Vídeos</span>
                <Film className="w-3.5 h-3.5 text-neutral-500" />
              </div>
              <div className="text-xl font-semibold text-white font-mono">
                {stats?.total ?? 0}
              </div>
              <p className="text-[11px] text-neutral-500">Indexados no catálogo SQLite</p>
            </div>

            <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-neutral-400">
                <span>Espaço Total</span>
                <HardDrive className="w-3.5 h-3.5 text-neutral-500" />
              </div>
              <div className="text-xl font-semibold text-white font-mono">
                {stats?.totalSizeFormatted || '0 B'}
              </div>
              <p className="text-[11px] text-neutral-500">Armazenamento no Google Drive</p>
            </div>

            <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-neutral-400">
                <span>Duração Acumulada</span>
                <Clock className="w-3.5 h-3.5 text-neutral-500" />
              </div>
              <div className="text-xl font-semibold text-white font-mono">
                {stats?.totalDurationFormatted || '0s'}
              </div>
              <p className="text-[11px] text-neutral-500">Soma dos metadados</p>
            </div>

            <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-neutral-400">
                <span>Duplicatas Detectadas</span>
                <Copy className="w-3.5 h-3.5 text-neutral-500" />
              </div>
              <div className="text-xl font-semibold text-white font-mono">
                {duplicates.length} grupos
              </div>
              <p className="text-[11px] text-neutral-500 font-mono">
                {formatBytes(totalWastedBytes)} recuperáveis
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Format Distribution */}
            <section className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                  Distribuição por Formato
                </h3>
                <span className="text-[11px] text-neutral-500">Clique para filtrar</span>
              </div>

              {formatEntries.length === 0 ? (
                <p className="text-xs text-neutral-500 py-6 text-center">Sem dados de formato.</p>
              ) : (
                <div className="space-y-2.5">
                  {formatEntries.map(([fmt, count]) => {
                    const pct = stats?.total ? Math.round((count / stats.total) * 100) : 0;
                    const targetFilter = mapPipelineFormatToFilter(fmt);
                    return (
                      <button
                        key={fmt}
                        type="button"
                        disabled={!targetFilter}
                        onClick={() => targetFilter && onFilterByFormat(targetFilter)}
                        className="cursor-pointer w-full text-left group space-y-1 disabled:cursor-default"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-neutral-200 group-hover:text-white font-mono">
                            {fmt}
                          </span>
                          <span className="text-neutral-400 font-mono">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-neutral-900 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-white/85 group-hover:bg-white transition-all"
                            style={{ width: `${Math.max(2, pct)}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Top Recurring Names */}
            <section className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                  Nomes / Temas Mais Recorrentes
                </h3>
                <span className="text-[11px] text-neutral-500">Clique para buscar</span>
              </div>

              {!stats?.topNames || stats.topNames.length === 0 ? (
                <p className="text-xs text-neutral-500 py-6 text-center">
                  Nenhum tema recorrente identificado.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {stats.topNames.map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => onFilterByTag(item.name)}
                      className="cursor-pointer inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black hover:bg-neutral-900 border border-neutral-800 text-xs text-neutral-200 hover:text-white transition-colors"
                    >
                      <span>{item.name}</span>
                      <span className="text-[10px] font-mono text-neutral-500">{item.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : subTab === 'duplicates' ? (
        <div className="space-y-4">
          <div className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-neutral-300">
              Total: <strong className="text-white">{duplicates.length}</strong> grupos duplicados
            </span>
            <span className="font-mono text-neutral-400">
              Espaço desperdiçado: <strong className="text-white">{formatBytes(totalWastedBytes)}</strong>
            </span>
          </div>

          {duplicates.length === 0 ? (
            <div className="bg-neutral-950 border border-dashed border-neutral-800 rounded-xl py-16 text-center text-xs text-neutral-500">
              Nenhuma duplicata encontrada no catálogo atual.
            </div>
          ) : (
            <div className="space-y-3">
              {duplicates.map((group, idx) => (
                <div
                  key={`${group.canonical.id}-${idx}`}
                  className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-900">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{group.normName}</p>
                      <p className="text-[11px] text-neutral-500 font-mono">
                        1 principal + {group.duplicates.length} cópia(s)
                      </p>
                    </div>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-300">
                      -{formatBytes(group.wastedBytes)}
                    </span>
                  </div>

                  {/* Canonical + Duplicates */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {[
                      { video: group.canonical, isCanonical: true },
                      ...group.duplicates.map((d) => ({ video: d, isCanonical: false })),
                    ].map(({ video, isCanonical }) => (
                      <div
                        key={video.id}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-black border border-neutral-900"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={`/api/media/${encodeURIComponent(video.id)}/thumbnail?w=320`}
                            alt=""
                            className="w-14 h-9 rounded object-cover bg-neutral-900 border border-neutral-800 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-[9px] uppercase px-1.5 py-0.5 rounded font-mono shrink-0 ${
                                  isCanonical
                                    ? 'bg-white text-black font-semibold'
                                    : 'bg-neutral-900 text-neutral-400 border border-neutral-800'
                                }`}
                              >
                                {isCanonical ? 'Principal' : 'Cópia'}
                              </span>
                              <p className="text-xs text-neutral-200 truncate">{video.name}</p>
                            </div>
                            <p className="text-[10px] text-neutral-500 font-mono truncate">
                              {video.resolutionLabel} · {video.sizeFormatted}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onPlayVideo(video)}
                            title="Reproduzir"
                            className="cursor-pointer p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white transition-colors"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                          {video.webViewLink && (
                            <a
                              href={video.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Abrir no Google Drive"
                              className="p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <section className="bg-neutral-950 border border-neutral-900 rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-neutral-400" />
              <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-400">
                Atividade por Data de Criação (Últimos 60 dias com envios)
              </h3>
            </div>
          </div>

          {timeline.length === 0 ? (
            <p className="text-xs text-neutral-500 py-10 text-center">
              Nenhuma data de criação registrada no catálogo.
            </p>
          ) : (
            <div className="space-y-2">
              {timeline.map((row) => {
                const widthPct = Math.max(2, Math.round((row.count / maxTimelineCount) * 100));
                return (
                  <div key={row.date} className="flex items-center gap-3 text-xs">
                    <span className="w-24 font-mono text-neutral-400 shrink-0">{row.date}</span>
                    <div className="flex-1 h-2 bg-neutral-900 rounded-full overflow-hidden">
                      <div className="h-full bg-white/85" style={{ width: `${widthPct}%` }} />
                    </div>
                    <span className="w-12 text-right font-mono text-neutral-200 shrink-0">
                      {row.count}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default AnalyticsPanel;
