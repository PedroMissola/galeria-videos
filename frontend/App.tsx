import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from './hooks/useAuth';
import { useCatalogQuery } from './hooks/useCatalogQuery';
import { useScanJob } from './hooks/useScanJob';
import { useFavorites } from './hooks/useFavorites';
import { useNdiPlaylist } from './hooks/useNdiPlaylist';
import { api } from './services/api';
import type { VideoGroup } from './services/tags';
import type { DriveFolder, DriveVideo, ResolutionCategory, SortOption } from './types';
import { LoginView } from './pages/LoginView';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { FilterBar, type GroupByOption } from './components/gallery/FilterBar';
import { VideoCard } from './components/gallery/VideoCard';
import { VideoPlayerModal } from './components/gallery/VideoPlayerModal';
import { FolderSelectorModal } from './components/gallery/FolderSelectorModal';
import { Pagination } from './components/gallery/Pagination';
import { LiveStudio } from './components/studio/LiveStudio';
import {
  FolderOpen,
  Filter,
  RefreshCw,
  FolderSearch,
  Sparkles,
  Tag,
  Folder,
  Monitor,
  ChevronDown,
  ChevronUp,
  Radio,
  AlertTriangle,
  KeyRound,
} from 'lucide-react';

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
  } = useCatalogQuery(user?.id ?? null);

  const {
    isScanning,
    scanError,
    statusMessage: scanStatusMessage,
    start: startScan,
    cancel: cancelScan,
  } = useScanJob(user?.id ?? null, refetchCatalog);

  const { favorites, toggle: handleToggleFavorite } = useFavorites(user?.id ?? null);
  const { playlist: ndiPlaylist, update: setNdiPlaylist, toggle: handleToggleNdiPlaylist } =
    useNdiPlaylist(user?.id ?? null);

  const [detectedFolders, setDetectedFolders] = useState<DriveFolder[]>([]);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);
  const [gridDensity, setGridDensity] = useState<'compact' | 'normal' | 'large'>('normal');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [activeVideo, setActiveVideo] = useState<DriveVideo | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : false,
  );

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
    await startScan(folder.id, folder.name, true);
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

  const lastSyncFormatted = useMemo(() => {
    const lastSyncTime = summary?.lastSyncTime;
    if (!lastSyncTime) return null;
    const diffMinutes = Math.floor((Date.now() - lastSyncTime) / 60000);
    if (diffMinutes < 1) return 'SQLite: sincronizado agora';
    if (diffMinutes < 60) return `SQLite (${diffMinutes}m atrás)`;
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) return `SQLite (${diffHours}h atrás)`;
    return `SQLite (${Math.floor(diffHours / 24)}d atrás)`;
  }, [summary?.lastSyncTime]);

  const gridClasses = useMemo(() => {
    if (gridDensity === 'compact') {
      return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3';
    }
    if (gridDensity === 'large') {
      return 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6';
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
      <div className="min-h-screen bg-zinc-950 flex flex-col items-center justify-center text-zinc-400 gap-4">
        <div className="w-8 h-8 border-2 border-zinc-800 border-t-blue-500 rounded-full animate-spin" />
        <p className="text-sm font-medium tracking-wide">Verificando sessão...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginView onSignIn={handleSignIn} isLoading={isLoggingIn} error={authError} />;
  }

  const totalCatalogVideos = summary?.totalCatalogVideos ?? 0;
  const filteredCount = summary?.filteredCount ?? 0;

  return (
    <div className="h-screen bg-zinc-950 text-zinc-100 flex overflow-hidden selection:bg-blue-600 selection:text-white">
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        activeTab={filters.tab}
        onTabChange={(tab) => updateFilters({ tab }, false)}
        ndiPlaylistCount={ndiPlaylist.length}
        currentFolder={currentRootFolder}
        onOpenFolderPicker={handleOpenFolderPicker}
        folders={subfolders}
        selectedFolderId={filters.folderId}
        onSelectFolder={(folderId) => updateFilters({ folderId })}
        topTags={topTags}
        selectedTag={filters.tag}
        onSelectTag={(tag) => updateFilters({ tag })}
        totalVideos={totalCatalogVideos}
        totalSizeFormatted={summary?.totalCatalogSizeFormatted ?? '0 B'}
        lastSyncFormatted={lastSyncFormatted}
        isScanning={isScanning}
        onRefresh={handleRefresh}
        onCancelScan={cancelScan}
        user={user}
        driveConnected={driveConnected}
        onConnectDrive={handleConnectDrive}
        onDisconnectDrive={handleDisconnectDrive}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-y-auto scrollbar-thin">
        <Header
          user={user}
          currentFolder={currentRootFolder}
          totalVideos={totalCatalogVideos}
          filteredCount={filteredCount}
          totalSizeFormatted={summary?.totalCatalogSizeFormatted ?? '0 B'}
          isScanning={isScanning}
          onRefresh={handleRefresh}
          onOpenFolderPicker={handleOpenFolderPicker}
          onLogout={handleLogout}
          lastSyncFormatted={lastSyncFormatted}
          driveConnected={driveConnected}
          onConnectDrive={handleConnectDrive}
          activeTab={filters.tab}
          onTabChange={(tab) => updateFilters({ tab }, false)}
          ndiPlaylistCount={ndiPlaylist.length}
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
        />

        {filters.tab === 'ndi-studio' ? (
          <LiveStudio
            playlist={ndiPlaylist}
            onUpdatePlaylist={setNdiPlaylist}
            groups={catalogData?.groups ?? []}
            favorites={favorites}
            driveConnected={driveConnected}
            onConnectDrive={handleConnectDrive}
            onBackToGallery={() => updateFilters({ tab: 'gallery' }, false)}
          />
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
              favoritesCount={summary?.favoritesCount ?? favorites.size}
              selectedTag={filters.tag}
              onSelectTag={(tag) => updateFilters({ tag })}
              selectedFolderId={filters.folderId}
              selectedFolderName={selectedFolderName}
              onResetFilters={resetAllFilters}
              groupBy={filters.groupBy}
              onGroupByChange={(groupBy: GroupByOption) => updateFilters({ groupBy })}
            />

            <main className="flex-1 max-w-7xl w-full mx-auto px-4 md:px-8 py-6">
              {driveNeedsReconnect && (
                <div className="mb-6 p-4 rounded-2xl bg-amber-950/60 border border-amber-500/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-200 text-xs shadow-lg">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="font-semibold text-amber-100 text-sm">
                        Autorização do Google Drive pendente ou expirada
                      </p>
                      <p className="text-amber-300/80 text-[11px] mt-0.5">
                        Você pode navegar pelo catálogo normalmente. Conecte o Google Drive para reproduzir, baixar ou sincronizar novos vídeos.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={handleConnectDrive}
                    className="cursor-pointer shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs transition-colors shadow-md shadow-amber-500/20"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Conectar Google Drive</span>
                  </button>
                </div>
              )}

              {isScanning && (
                <div className="mb-6 p-4 rounded-2xl bg-blue-950/30 border border-blue-800/50 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-blue-600/20 text-blue-400 flex items-center justify-center">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-blue-200">
                        {scanStatusMessage || 'Indexando Google Drive em segundo plano...'}
                      </p>
                      <p className="text-xs text-blue-400/80">
                        A galeria continua utilizável enquanto os lotes são atualizados no SQLite.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={cancelScan}
                    className="cursor-pointer px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-300"
                  >
                    Cancelar
                  </button>
                </div>
              )}

              {(scanError || catalogError) && (
                <div className="mb-6 p-4 rounded-2xl bg-red-950/40 border border-red-800/60 flex items-center justify-between gap-4 text-red-300 text-sm">
                  <div>
                    <p className="font-semibold">Erro na operação</p>
                    <p className="text-xs text-red-400 mt-0.5">{scanError || catalogError}</p>
                  </div>
                  <button
                    onClick={handleRefresh}
                    className="cursor-pointer px-3 py-1.5 rounded-lg bg-red-900/50 hover:bg-red-800/60 text-xs font-medium text-red-100"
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
                      className="rounded-2xl bg-zinc-900/50 border border-zinc-800/60 overflow-hidden animate-pulse"
                    >
                      <div className="aspect-video bg-zinc-800/70" />
                      <div className="p-3.5 space-y-2.5">
                        <div className="h-3 bg-zinc-800 rounded w-2/3" />
                        <div className="h-4 bg-zinc-800 rounded w-full" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : totalCatalogVideos === 0 && !isScanning ? (
                <div className="flex flex-col items-center justify-center py-20 px-4 text-center border border-dashed border-zinc-800 rounded-3xl bg-zinc-900/20">
                  <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500 mb-4 shadow-inner">
                    <FolderOpen className="w-8 h-8" />
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-200 mb-2">
                    Nenhum vídeo encontrado nesta pasta
                  </h3>
                  <p className="text-sm text-zinc-400 max-w-md mb-6">
                    {currentRootFolder
                      ? `A pasta "${currentRootFolder.name}" não possui vídeos indexados ainda.`
                      : 'Conecte seu Google Drive e selecione a pasta raiz (ex: FUNDOS) para iniciar a indexação.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {!driveConnected ? (
                      <button
                        onClick={handleConnectDrive}
                        className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-semibold transition-colors"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>Conectar Google Drive</span>
                      </button>
                    ) : (
                      <button
                        onClick={handleOpenFolderPicker}
                        className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
                      >
                        <FolderSearch className="w-4 h-4" />
                        <span>Selecionar outra pasta</span>
                      </button>
                    )}
                    {currentRootFolder && driveConnected && (
                      <button
                        onClick={handleRefresh}
                        className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm font-medium transition-colors"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>Sincronizar agora</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : filteredCount === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 px-4 text-center border border-dashed border-zinc-800 rounded-3xl bg-zinc-900/20">
                  <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500 mb-4">
                    <Filter className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-semibold text-zinc-200 mb-1">
                    Nenhum vídeo corresponde aos filtros
                  </h3>
                  <p className="text-xs text-zinc-400 mb-4">
                    Tente ajustar a busca ou limpar os filtros ativos.
                  </p>
                  <button
                    onClick={resetAllFilters}
                    className="cursor-pointer px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 transition-colors"
                  >
                    Limpar filtros
                  </button>
                </div>
              ) : (
                <>
                  {/* Results Counter & Page Info */}
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-5 text-xs text-zinc-400">
                    <div className="flex flex-wrap items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                      {catalogData?.mode === 'grouped' && pagination ? (
                        <span>
                          Exibindo <strong className="text-zinc-200">{catalogData.groups.length}</strong> de{' '}
                          <strong className="text-zinc-200">{pagination.totalGroups}</strong> grupos ({filteredCount} vídeos)
                        </span>
                      ) : pagination ? (
                        <span>
                          Exibindo{' '}
                          <strong className="text-zinc-200">
                            {(pagination.page - 1) * pagination.limit + 1}–
                            {Math.min(pagination.page * pagination.limit, pagination.totalItems)}
                          </strong>{' '}
                          de <strong className="text-zinc-200">{pagination.totalItems}</strong>{' '}
                          {pagination.totalItems === 1 ? 'vídeo' : 'vídeos'}
                        </span>
                      ) : null}
                    </div>

                    {pagination && pagination.totalPages > 1 && (
                      <span className="text-zinc-500 font-mono text-[11px]">
                        Página {pagination.page} de {pagination.totalPages}
                      </span>
                    )}
                  </div>

                  {/* Video Cards Grid or Paginated Grouped Sections */}
                  {catalogData?.mode === 'grouped' ? (
                    <div className="space-y-6">
                      {catalogData.groups.map((group) => {
                        const isCollapsed = collapsedGroups.has(group.id);
                        return (
                          <div
                            key={group.id}
                            className="bg-zinc-900/40 border border-zinc-800/80 rounded-2xl p-4 md:p-5 transition-all"
                          >
                            <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80 mb-4 gap-3">
                              <div
                                onClick={() => toggleCollapseGroup(group.id)}
                                className="cursor-pointer flex items-center gap-2.5 min-w-0 select-none group"
                              >
                                <div className="p-1.5 rounded-xl bg-zinc-800 text-blue-400 group-hover:bg-blue-600/20 transition-colors">
                                  {filters.groupBy === 'theme' ? (
                                    <Tag className="w-4 h-4" />
                                  ) : filters.groupBy === 'folder' ? (
                                    <Folder className="w-4 h-4 text-amber-400" />
                                  ) : (
                                    <Monitor className="w-4 h-4 text-indigo-400" />
                                  )}
                                </div>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <h3 className="text-sm md:text-base font-semibold text-zinc-100 group-hover:text-blue-400 transition-colors truncate">
                                      {group.name}
                                    </h3>
                                    <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700">
                                      {group.count} {group.count === 1 ? 'vídeo' : 'vídeos'}
                                    </span>
                                    {group.totalSizeFormatted && (
                                      <span className="hidden sm:inline-block text-[11px] font-mono text-zinc-500">
                                        • {group.totalSizeFormatted}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  onClick={() => handleTransmitGroup(group)}
                                  title={`Adicionar os ${group.count} vídeos deste grupo à fila OBS Live`}
                                  className="cursor-pointer text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-red-600/15 hover:bg-red-600/25 text-red-400 border border-red-500/30 transition-colors flex items-center gap-1.5"
                                >
                                  <Radio className="w-3.5 h-3.5 animate-pulse" />
                                  <span>Transmitir OBS ({group.count})</span>
                                </button>

                                <button
                                  onClick={() => handleFilterSingleGroup(group)}
                                  className="cursor-pointer text-[11px] font-medium px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors hidden sm:inline-block"
                                >
                                  Filtrar só este
                                </button>

                                <button
                                  onClick={() => toggleCollapseGroup(group.id)}
                                  className="cursor-pointer p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
                                  title={isCollapsed ? 'Expandir grupo' : 'Recolher grupo'}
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
                                    />
                                  ))}
                                </div>
                                {group.hasMoreVideos && (
                                  <div className="mt-3 pt-3 border-t border-zinc-800/60 flex justify-end">
                                    <button
                                      onClick={() => handleFilterSingleGroup(group)}
                                      className="cursor-pointer text-xs text-blue-400 hover:text-blue-300 font-medium"
                                    >
                                      Ver todos os {group.count} vídeos deste grupo →
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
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

      <VideoPlayerModal
        video={activeVideo}
        onClose={() => setActiveVideo(null)}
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
