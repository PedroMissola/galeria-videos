import React, { Suspense, useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from './hooks/useAuth';
import { useCatalogQuery } from './hooks/useCatalogQuery';
import { useScanJob } from './hooks/useScanJob';
import { useRealtimeEvents } from './hooks/useRealtimeEvents';
import { useFavorites } from './hooks/useFavorites';
import { useNdiPlaylist } from './hooks/useNdiPlaylist';
import { api } from './services/api';
import type { VideoGroup } from './services/tags';
import type { DriveFolder, DriveVideo, ResolutionCategory } from './types';
import { LoginView } from './pages/LoginView';
import { Sidebar } from './components/layout/Sidebar';
import { FilterBar, type GroupByOption } from './components/gallery/FilterBar';
import { VideoCard } from './components/gallery/VideoCard';
import { FolderSelectorModal } from './components/gallery/FolderSelectorModal';
import { Pagination } from './components/gallery/Pagination';
import {
  FolderOpen,
  Filter,
  RefreshCw,
  FolderSearch,
  ChevronDown,
  ChevronUp,
  Radio,
  AlertTriangle,
  KeyRound,
} from 'lucide-react';

import type { LivePlaybackState } from './components/studio/LiveStudio';

const LiveStudio = React.lazy(() => import('./components/studio/LiveStudio'));
const VideoPlayerModal = React.lazy(() => import('./components/gallery/VideoPlayerModal'));
const AnalyticsPanel = React.lazy(() => import('./components/analytics/AnalyticsPanel'));
const SystemControlPanel = React.lazy(() => import('./components/system/SystemControlPanel'));

const PanelFallback = () => (
  <div className="flex-1 flex items-center justify-center py-24 text-neutral-500 gap-2.5 text-xs">
    <div className="w-4 h-4 border-2 border-neutral-800 border-t-white rounded-full animate-spin" />
    <span>Carregando módulo...</span>
  </div>
);

export default function App() {
  const {
    user,
    isChecking: isAuthChecking,
    isLoggingIn,
    error: authError,
    driveConnected,
    driveNeedsReconnect,
    signIn: handleSignIn,
    connectDrive: handleConnectDrive,
    disconnectDrive: handleDisconnectDrive,
    signOut: handleLogout,
  } = useAuth();

  const {
    filters,
    updateFilters,
    resetAllFilters,
    data: catalogData,
    isLoading: isCatalogLoading,
    error: catalogError,
    refetch: refetchCatalog,
    handleCatalogDelta,
  } = useCatalogQuery(user?.id ?? null);

  const [sseConnected, setSseConnected] = useState(false);
  const [thumbVersions, setThumbVersions] = useState<Record<string, number>>({});
  const [jobFailureAlert, setJobFailureAlert] = useState<{ type: string; error: string } | null>(null);
  const [jobsEventTick, setJobsEventTick] = useState(0);

  const {
    isScanning,
    scanError,
    statusMessage: scanStatusMessage,
    start: startScan,
    cancel: cancelScan,
    handleRealtimeProgress,
  } = useScanJob(user?.id ?? null, refetchCatalog, sseConnected);

  const { isConnected } = useRealtimeEvents(user?.id ?? null, {
    onJobProgress: (payload) => {
      handleRealtimeProgress(payload);
      setJobsEventTick((t) => t + 1);
    },
    onJobStatus: (payload) => {
      setJobsEventTick((t) => t + 1);
      if (payload?.status === 'failed') {
        setJobFailureAlert({
          type: String(payload.type || 'worker'),
          error: String(payload.error || 'Falha na execução em segundo plano.'),
        });
      }
    },
    onCatalogDelta: handleCatalogDelta,
    onThumbnailReady: ({ videoId }) => {
      if (!videoId) return;
      setThumbVersions((prev) => ({ ...prev, [videoId]: (prev[videoId] || 0) + 1 }));
    },
  });

  useEffect(() => {
    setSseConnected(isConnected);
  }, [isConnected]);

  const { favorites, toggle: handleToggleFavorite } = useFavorites(user?.id ?? null);
  const { playlist: ndiPlaylist, update: setNdiPlaylist, toggle: handleToggleNdiPlaylist } =
    useNdiPlaylist(user?.id ?? null);

  const [detectedFolders, setDetectedFolders] = useState<DriveFolder[]>([]);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);
  const [gridDensity, setGridDensity] = useState<'compact' | 'normal' | 'large'>('normal');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [activeVideo, setActiveVideo] = useState<DriveVideo | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [livePlayback, setLivePlayback] = useState<LivePlaybackState>({
    channel: null,
    channelKey: null,
    currentIndex: 0,
    isPlaying: false,
    hydrated: false,
  });

  useEffect(() => {
    setLivePlayback({
      channel: null,
      channelKey: null,
      currentIndex: 0,
      isPlaying: false,
      hydrated: false,
    });
  }, [user?.id]);

  // Load persisted UI preferences (only override limit if not explicitly set in URL)
  useEffect(() => {
    if (!user?.id) return;
    api
      .getPreferences()
      .then((prefs) => {
        if (!prefs) return;
        if (prefs.density && ['compact', 'normal', 'large'].includes(prefs.density)) {
          setGridDensity(prefs.density as 'compact' | 'normal' | 'large');
        }
        const urlLimit = new URLSearchParams(window.location.search).get('limit');
        if (!urlLimit && prefs.itemsPerPage) {
          updateFilters({ limit: prefs.itemsPerPage }, false);
        }
      })
      .catch((err) => console.warn('Erro ao carregar preferências:', err));
  }, [user?.id, updateFilters]);

  const summary = catalogData?.summary;
  const facets = catalogData?.facets;
  const pagination = catalogData?.pagination;
  const currentRootFolder = summary?.rootFolder ?? null;
  const subfolders = facets?.folders ?? [];
  const topTags = facets?.topTags ?? [];
  const resolutionCounts = facets?.formats ?? { all: 0 };

  // Auto-discover FUNDOS folder if user has Drive connected and an empty catalog
  useEffect(() => {
    if (
      !user?.id ||
      !driveConnected ||
      !catalogData ||
      catalogData.summary.totalCatalogVideos > 0 ||
      catalogData.summary.rootFolder ||
      isScanning ||
      isCatalogLoading
    ) {
      return;
    }

    let cancelled = false;
    api
      .searchDriveFolders('FUNDOS')
      .then((candidates) => {
        if (cancelled) return;
        setDetectedFolders(candidates);
        if (candidates.length > 0) {
          const selected = candidates[0];
          startScan(selected.id, selected.name).catch(() => {});
        } else {
          setIsFolderPickerOpen(true);
        }
      })
      .catch(() => {
        if (!cancelled) setIsFolderPickerOpen(true);
      });

    return () => {
      cancelled = true;
    };
  }, [
    user?.id,
    driveConnected,
    catalogData,
    isScanning,
    isCatalogLoading,
    startScan,
  ]);

  const handleRefresh = async () => {
    try {
      if (!driveConnected) {
        await handleConnectDrive();
        return;
      }

      if (currentRootFolder) {
        await startScan(currentRootFolder.id, currentRootFolder.name, false);
      } else {
        const candidates = await api.searchDriveFolders('FUNDOS');
        setDetectedFolders(candidates);
        if (candidates.length > 0) {
          await startScan(candidates[0].id, candidates[0].name, true);
        } else {
          setIsFolderPickerOpen(true);
        }
      }
    } catch (err) {
      console.warn('Falha ao atualizar catálogo:', err);
    }
  };

  const handleCustomFolderSearch = async (folderName: string) => {
    const results = await api.searchDriveFolders(folderName);
    setDetectedFolders(results);
    if (results.length === 0) {
      throw new Error(`Nenhuma pasta encontrada contendo "${folderName}"`);
    }
  };

  const handleSelectRootFolder = async (folder: DriveFolder) => {
    setIsFolderPickerOpen(false);
    updateFilters({ folderId: 'all', page: 1 });
    try {
      await startScan(folder.id, folder.name, true);
    } catch (err) {
      console.warn('Falha ao iniciar varredura da pasta selecionada:', err);
    }
  };

  const handleOpenFolderPicker = async () => {
    setIsFolderPickerOpen(true);
    if (driveConnected && detectedFolders.length === 0) {
      api
        .searchDriveFolders('FUNDOS')
        .then(setDetectedFolders)
        .catch(() => {});
    }
  };

  const handleToggleFavoriteWithRefetch = async (videoId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    await handleToggleFavorite(videoId);
    if (filters.favorites) {
      refetchCatalog();
    }
  };

  const handleTransmitGroup = useCallback(
    async (group: VideoGroup) => {
      let videosToTransmit = group.videos;
      if (group.hasMoreVideos && group.filterType && group.filterValue) {
        try {
          const res = await api.queryVideos({
            q: filters.q,
            favorites: filters.favorites,
            sort: filters.sort,
            format: group.filterType === 'format' ? group.filterValue : filters.format,
            folderId: group.filterType === 'folder' ? group.filterValue : filters.folderId,
            tag: group.filterType === 'tag' ? group.filterValue : filters.tag,
            groupBy: 'none',
            page: 1,
            limit: 100,
          });
          if (res.items.length > 0) {
            videosToTransmit = res.items;
          }
        } catch {
          // Fall back to preview slice
        }
      }
      setNdiPlaylist(videosToTransmit);
      updateFilters({ tab: 'ndi-studio' }, false);
    },
    [filters, setNdiPlaylist, updateFilters],
  );

  const handleFilterSingleGroup = (group: VideoGroup) => {
    if (group.filterType === 'folder' && group.filterValue) {
      updateFilters({ folderId: group.filterValue, groupBy: 'none' });
    } else if (group.filterType === 'format' && group.filterValue) {
      updateFilters({ format: group.filterValue as ResolutionCategory, groupBy: 'none' });
    } else if (group.filterValue) {
      updateFilters({ tag: group.filterValue, groupBy: 'none' });
    }
  };

  const handleItemsPerPageChange = (newCount: number) => {
    updateFilters({ limit: newCount, page: 1 }, false);
    api.setPreferences({ itemsPerPage: newCount, density: gridDensity }).catch(console.warn);
  };

  const handleGridDensityChange = (newDensity: 'compact' | 'normal' | 'large') => {
    setGridDensity(newDensity);
    api.setPreferences({ itemsPerPage: filters.limit, density: newDensity }).catch(console.warn);
  };

  const toggleCollapseGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const gridClasses = useMemo(() => {
    if (gridDensity === 'compact') {
      return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3';
    }
    if (gridDensity === 'large') {
      return 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5';
    }
    return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4';
  }, [gridDensity]);

  const visibleVideos = useMemo(() => {
    if (!catalogData) return [];
    if (catalogData.mode === 'grid') return catalogData.items;
    return catalogData.groups.flatMap((g) => g.videos);
  }, [catalogData]);

  const activeVideoIndex = activeVideo
    ? visibleVideos.findIndex((v) => v.id === activeVideo.id)
    : -1;

  const selectedFolderName = useMemo(() => {
    if (filters.folderId === 'all') return undefined;
    return subfolders.find((f) => f.id === filters.folderId)?.name;
  }, [filters.folderId, subfolders]);

  if (isAuthChecking) {
    return (
      <div className="min-h-screen bg-black flex flex-col items-center justify-center text-neutral-400 gap-3">
        <div className="w-7 h-7 border-2 border-neutral-800 border-t-white rounded-full animate-spin" />
        <p className="text-xs font-medium tracking-wide">Verificando sessão...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginView onSignIn={handleSignIn} isLoading={isLoggingIn} error={authError} />;
  }

  const totalCatalogVideos = summary?.totalCatalogVideos ?? 0;
  const filteredCount = summary?.filteredCount ?? 0;

  return (
    <div className="h-screen bg-black text-neutral-100 flex overflow-hidden selection:bg-white selection:text-black">
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        activeTab={filters.tab}
        onTabChange={(tab) => updateFilters({ tab }, false)}
        showOnlyFavorites={filters.favorites}
        favoritesCount={summary?.favoritesCount ?? favorites.size}
        onSelectGallery={() => updateFilters({ tab: 'gallery', favorites: false })}
        onSelectFavorites={() => updateFilters({ tab: 'gallery', favorites: true })}
        ndiPlaylistCount={ndiPlaylist.length}
        currentFolder={currentRootFolder}
        onOpenFolderPicker={handleOpenFolderPicker}
        folders={subfolders}
        selectedFolderId={filters.folderId}
        onSelectFolder={(folderId) => updateFilters({ tab: 'gallery', folderId })}
        topTags={topTags}
        selectedTag={filters.tag}
        onSelectTag={(tag) => updateFilters({ tab: 'gallery', tag })}
        totalVideos={totalCatalogVideos}
        isScanning={isScanning}
        onRefresh={handleRefresh}
        onCancelScan={cancelScan}
        user={user}
        driveConnected={driveConnected}
        onConnectDrive={handleConnectDrive}
        onDisconnectDrive={handleDisconnectDrive}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-y-auto scrollbar-thin bg-black">
        {filters.tab === 'ndi-studio' ? (
          <Suspense fallback={<PanelFallback />}>
            <LiveStudio
              playlist={ndiPlaylist}
              onUpdatePlaylist={setNdiPlaylist}
              groups={catalogData?.groups ?? []}
              favorites={favorites}
              driveConnected={driveConnected}
              onConnectDrive={handleConnectDrive}
              onBackToGallery={() => updateFilters({ tab: 'gallery' }, false)}
              onOpenMobileMenu={() => setIsSidebarOpen(true)}
              liveState={livePlayback}
              onLiveStateChange={setLivePlayback}
            />
          </Suspense>
        ) : filters.tab === 'analytics' ? (
          <Suspense fallback={<PanelFallback />}>
            <AnalyticsPanel
              onPlayVideo={(v) => setActiveVideo(v)}
              onFilterByTag={(tagName) => updateFilters({ tab: 'gallery', q: tagName, tag: null })}
              onFilterByFormat={(format) => updateFilters({ tab: 'gallery', format })}
              onOpenMobileMenu={() => setIsSidebarOpen(true)}
            />
          </Suspense>
        ) : filters.tab === 'system' ? (
          <Suspense fallback={<PanelFallback />}>
            <SystemControlPanel
              sseConnected={sseConnected}
              refreshSignal={jobsEventTick}
              onOpenMobileMenu={() => setIsSidebarOpen(true)}
            />
          </Suspense>
        ) : (
          <>
            <FilterBar
              searchQuery={filters.q}
              onSearchChange={(q) => updateFilters({ q })}
              selectedResolution={filters.format}
              onSelectResolution={(format) => updateFilters({ format })}
              onSelectFolder={(folderId) => updateFilters({ folderId })}
              sortBy={filters.sort}
              onSortChange={(sort) => updateFilters({ sort })}
              resolutionCounts={resolutionCounts}
              gridDensity={gridDensity}
              onGridDensityChange={handleGridDensityChange}
              showOnlyFavorites={filters.favorites}
              onToggleFavorites={() => updateFilters({ favorites: !filters.favorites })}
              selectedTag={filters.tag}
              onSelectTag={(tag) => updateFilters({ tag })}
              selectedFolderId={filters.folderId}
              selectedFolderName={selectedFolderName}
              selectedCategory={filters.category}
              onSelectCategory={(category) => updateFilters({ category })}
              availableCategories={facets?.categories ?? []}
              selectedColor={filters.color}
              onSelectColor={(color) => updateFilters({ color })}
              availableColors={facets?.colors ?? []}
              selectedLanguage={filters.language}
              onSelectLanguage={(language) => updateFilters({ language })}
              availableLanguages={facets?.languages ?? []}
              onResetFilters={resetAllFilters}
              groupBy={filters.groupBy}
              onGroupByChange={(groupBy: GroupByOption) => updateFilters({ groupBy })}
              onOpenMobileMenu={() => setIsSidebarOpen(true)}
            />

            <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
              {jobFailureAlert && (
                <div className="mb-5 px-4 py-2.5 rounded-xl bg-red-950/60 border border-red-800/70 flex items-center justify-between gap-3 text-xs text-red-200">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                    <span>
                      Falha no serviço <strong>{jobFailureAlert.type}</strong>: {jobFailureAlert.error}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setJobFailureAlert(null)}
                    className="cursor-pointer px-2.5 py-1 rounded-lg bg-red-900/60 hover:bg-red-800 text-red-100"
                  >
                    Dispensar
                  </button>
                </div>
              )}

              {driveNeedsReconnect && (
                <div className="mb-5 px-4 py-2.5 rounded-xl bg-neutral-950 border border-neutral-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 text-neutral-200">
                    <AlertTriangle className="w-4 h-4 text-neutral-400 shrink-0" />
                    <span className="font-medium">Autorização do Google Drive expirada.</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleConnectDrive}
                    className="cursor-pointer shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black font-medium text-xs transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Conectar Drive</span>
                  </button>
                </div>
              )}

              {isScanning && (
                <div className="mb-5 px-4 py-2.5 rounded-xl bg-neutral-950 border border-neutral-800 flex items-center justify-between gap-4 text-xs">
                  <div className="flex items-center gap-2.5 text-neutral-200 min-w-0">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-white shrink-0" />
                    <span className="truncate">
                      {scanStatusMessage || 'Indexando Google Drive...'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={cancelScan}
                    className="cursor-pointer shrink-0 px-2.5 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-300 hover:text-white transition-colors"
                  >
                    Cancelar
                  </button>
                </div>
              )}

              {(scanError || catalogError) && (
                <div className="mb-5 px-4 py-2.5 rounded-xl bg-neutral-950 border border-neutral-700 flex items-center justify-between gap-4 text-xs">
                  <span className="text-neutral-200 truncate">{scanError || catalogError}</span>
                  <button
                    type="button"
                    onClick={handleRefresh}
                    className="cursor-pointer shrink-0 px-3 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-black font-medium text-xs transition-colors"
                  >
                    Tentar novamente
                  </button>
                </div>
              )}

              {isCatalogLoading && !catalogData ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div
                      key={i}
                      className="rounded-xl bg-neutral-950 border border-neutral-900 overflow-hidden animate-pulse"
                    >
                      <div className="aspect-video bg-neutral-900" />
                      <div className="p-3 space-y-2">
                        <div className="h-3 bg-neutral-900 rounded w-2/3" />
                        <div className="h-2.5 bg-neutral-900 rounded w-1/2" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : totalCatalogVideos === 0 && !isScanning && !catalogError ? (
                <div className="flex flex-col items-center justify-center py-20 px-4 text-center border border-dashed border-neutral-800 rounded-2xl bg-neutral-950">
                  <div className="w-12 h-12 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-400 mb-4">
                    <FolderOpen className="w-6 h-6" />
                  </div>
                  <h3 className="text-sm font-medium text-white mb-1.5">
                    Nenhum vídeo encontrado
                  </h3>
                  <p className="text-xs text-neutral-500 max-w-sm mb-5">
                    {currentRootFolder
                      ? `A pasta "${currentRootFolder.name}" não possui vídeos indexados.`
                      : 'Conecte o Google Drive e selecione uma pasta raiz.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    {!driveConnected ? (
                      <button
                        type="button"
                        onClick={handleConnectDrive}
                        className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Conectar Drive</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleOpenFolderPicker}
                        className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors"
                      >
                        <FolderSearch className="w-3.5 h-3.5" />
                        <span>Selecionar pasta</span>
                      </button>
                    )}
                    {currentRootFolder && driveConnected && (
                      <button
                        type="button"
                        onClick={handleRefresh}
                        className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-medium transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Sincronizar</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : filteredCount === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 px-4 text-center border border-dashed border-neutral-800 rounded-2xl bg-neutral-950">
                  <div className="w-11 h-11 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-400 mb-3">
                    <Filter className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-medium text-white mb-1">
                    Nenhum vídeo encontrado
                  </h3>
                  <p className="text-xs text-neutral-500 mb-4">
                    Ajuste a busca ou limpe os filtros ativos.
                  </p>
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="cursor-pointer px-4 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black text-xs font-medium transition-colors"
                  >
                    Limpar filtros
                  </button>
                </div>
              ) : (
                <>
                  {/* Video Cards Grid or Paginated Grouped Sections */}
                  {catalogData?.mode === 'grouped' ? (
                    <div className="space-y-8">
                      {catalogData.groups.map((group) => {
                        const isCollapsed = collapsedGroups.has(group.id);
                        return (
                          <section key={group.id}>
                            <div className="flex items-center justify-between pb-2.5 border-b border-neutral-900 mb-4 gap-3">
                              <button
                                type="button"
                                onClick={() => toggleCollapseGroup(group.id)}
                                className="cursor-pointer flex items-center gap-2 min-w-0 text-left group"
                              >
                                <h3 className="text-sm font-medium text-neutral-100 group-hover:text-white truncate">
                                  {group.name}
                                </h3>
                                <span className="text-[11px] font-mono text-neutral-500 shrink-0">
                                  {group.count}
                                </span>
                              </button>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleTransmitGroup(group)}
                                  title={`Adicionar ${group.count} vídeos à fila OBS`}
                                  className="cursor-pointer text-[11px] font-medium px-2.5 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 transition-colors flex items-center gap-1.5"
                                >
                                  <Radio className="w-3 h-3" />
                                  <span>OBS</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleFilterSingleGroup(group)}
                                  className="cursor-pointer text-[11px] font-medium px-2.5 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-800 transition-colors hidden sm:inline-block"
                                >
                                  Filtrar
                                </button>

                                <button
                                  type="button"
                                  onClick={() => toggleCollapseGroup(group.id)}
                                  className="cursor-pointer p-1 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
                                  title={isCollapsed ? 'Expandir' : 'Recolher'}
                                >
                                  {isCollapsed ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronUp className="w-4 h-4" />
                                  )}
                                </button>
                              </div>
                            </div>

                            {!isCollapsed && (
                              <>
                                <div className={`grid ${gridClasses}`}>
                                  {group.videos.map((video) => (
                                    <VideoCard
                                      key={video.id}
                                      video={video}
                                      onPlay={(v) => setActiveVideo(v)}
                                      density={gridDensity}
                                      isFavorite={Boolean(video.isFavorite) || favorites.has(video.id)}
                                      onToggleFavorite={handleToggleFavoriteWithRefetch}
                                      isInNdiPlaylist={ndiPlaylist.some((v) => v.id === video.id)}
                                      onToggleNdiPlaylist={handleToggleNdiPlaylist}
                                      thumbVersion={thumbVersions[video.id]}
                                    />
                                  ))}
                                </div>
                                {group.hasMoreVideos && (
                                  <div className="mt-3 flex justify-end">
                                    <button
                                      type="button"
                                      onClick={() => handleFilterSingleGroup(group)}
                                      className="cursor-pointer text-xs text-neutral-400 hover:text-white font-medium transition-colors"
                                    >
                                      Ver todos ({group.count}) →
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </section>
                        );
                      })}
                    </div>
                  ) : (
                    <div className={`grid ${gridClasses}`}>
                      {(catalogData?.items ?? []).map((video) => (
                        <VideoCard
                          key={video.id}
                          video={video}
                          onPlay={(v) => setActiveVideo(v)}
                          density={gridDensity}
                          isFavorite={Boolean(video.isFavorite) || favorites.has(video.id)}
                          onToggleFavorite={handleToggleFavoriteWithRefetch}
                          isInNdiPlaylist={ndiPlaylist.some((v) => v.id === video.id)}
                          onToggleNdiPlaylist={handleToggleNdiPlaylist}
                          thumbVersion={thumbVersions[video.id]}
                        />
                      ))}
                    </div>
                  )}

                  {pagination && (
                    <div className="mt-8">
                      <Pagination
                        currentPage={pagination.page}
                        totalItems={
                          catalogData?.mode === 'grouped'
                            ? pagination.totalGroups
                            : pagination.totalItems
                        }
                        itemsPerPage={pagination.limit}
                        itemLabel={catalogData?.mode === 'grouped' ? 'grupos' : 'vídeos'}
                        onPageChange={(page) => {
                          updateFilters({ page }, false);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onItemsPerPageChange={handleItemsPerPageChange}
                      />
                    </div>
                  )}
                </>
              )}
            </main>
          </>
        )}
      </div>

      {activeVideo && (
        <Suspense fallback={null}>
          <VideoPlayerModal
            video={activeVideo}
            onClose={() => setActiveVideo(null)}
            onSelectVideo={(v) => setActiveVideo(v)}
            hasNext={activeVideoIndex >= 0 && activeVideoIndex < visibleVideos.length - 1}
            hasPrev={activeVideoIndex > 0}
            onNext={() => {
              if (activeVideoIndex >= 0 && activeVideoIndex < visibleVideos.length - 1) {
                setActiveVideo(visibleVideos[activeVideoIndex + 1]);
              }
            }}
            onPrev={() => {
              if (activeVideoIndex > 0) {
                setActiveVideo(visibleVideos[activeVideoIndex - 1]);
              }
            }}
            currentIndex={Math.max(0, activeVideoIndex)}
            totalCount={visibleVideos.length}
            isFavorite={
              activeVideo ? Boolean(activeVideo.isFavorite) || favorites.has(activeVideo.id) : false
            }
            onToggleFavorite={(id) => handleToggleFavoriteWithRefetch(id)}
          />
        </Suspense>
      )}

      <FolderSelectorModal
        isOpen={isFolderPickerOpen}
        onClose={() => setIsFolderPickerOpen(false)}
        detectedFolders={detectedFolders}
        currentFolder={currentRootFolder}
        onSelectFolder={handleSelectRootFolder}
        onCustomSearch={handleCustomFolderSearch}
      />
    </div>
  );
}
