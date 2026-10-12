import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from './hooks/useAuth';
import { useVideosCache } from './hooks/useVideosCache';
import { useFavorites } from './hooks/useFavorites';
import { useNdiPlaylist } from './hooks/useNdiPlaylist';
import { api } from './services/api';
import { findFundosFolders, filterAndSortVideos, formatBytes } from './services/drive';
import {
  extractTopVideoTags,
  groupVideosByCleanTheme,
  groupVideosByFolder,
  groupVideosByResolution,
  getPipelineResolution,
  type VideoGroup,
} from './services/tags';
import type { DriveFolder, DriveVideo, ResolutionCategory, SortOption } from './types';
import { LoginView } from './components/LoginView';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { FilterBar, type GroupByOption } from './components/FilterBar';
import { VideoCard } from './components/VideoCard';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { FolderSelectorModal } from './components/FolderSelectorModal';
import { Pagination } from './components/Pagination';
import { LiveStudio } from './components/LiveStudio';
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
  // 1. Auth Hook (GIS puro com sub)
  const {
    user,
    accessToken,
    isChecking: isAuthChecking,
    isLoggingIn,
    error: authError,
    isTokenExpired,
    expiredReason,
    signIn: handleSignIn,
    signOut: handleLogout,
  } = useAuth();

  // 2. Data & Persistence Hooks (SQLite Backend)
  const {
    videos,
    subfolders,
    rootFolder: currentRootFolder,
    lastSyncTime,
    isScanning,
    isHydrating,
    scanError,
    statusMessage: scanStatusMessage,
    scan: scanFolder,
    setRootFolder: setCurrentRootFolder,
  } = useVideosCache(user?.sub ?? null);

  const { favorites, toggle: handleToggleFavorite } = useFavorites(user?.sub ?? null);
  const { playlist: ndiPlaylist, update: setNdiPlaylist, toggle: handleToggleNdiPlaylist } =
    useNdiPlaylist(user?.sub ?? null);

  // Active view tab: 'gallery' or 'ndi-studio'
  const [activeTab, setActiveTab] = useState<'gallery' | 'ndi-studio'>('gallery');

  // Folder selector state
  const [detectedFolders, setDetectedFolders] = useState<DriveFolder[]>([]);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);

  // Filters & Layout
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedResolution, setSelectedResolution] = useState<ResolutionCategory>('all');
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortOption>('upload-newest');
  const [gridDensity, setGridDensity] = useState<'compact' | 'normal' | 'large'>('normal');
  const [groupBy, setGroupBy] = useState<GroupByOption>('none');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [showOnlyFavorites, setShowOnlyFavorites] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 1280;
    }
    return false;
  });

  // Pagination state (default: 20 per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);

  // Active video modal
  const [activeVideo, setActiveVideo] = useState<DriveVideo | null>(null);

  // Load preferences from SQLite on mount
  useEffect(() => {
    if (!user?.sub) return;
    api.getPreferences()
      .then((prefs) => {
        if (prefs) {
          if (prefs.itemsPerPage) setItemsPerPage(prefs.itemsPerPage);
          if (prefs.density && ['compact', 'normal', 'large'].includes(prefs.density)) {
            setGridDensity(prefs.density as 'compact' | 'normal' | 'large');
          }
        }
      })
      .catch((err) => console.warn('Erro ao carregar preferências:', err));
  }, [user?.sub]);

  // Transmit an entire group to NDI Playout Studio
  const handleTransmitGroup = useCallback(
    (group: VideoGroup) => {
      setNdiPlaylist(group.videos);
      setActiveTab('ndi-studio');
    },
    [setNdiPlaylist],
  );

  // Initial folder lookup when accessToken is ready (only if cache is empty)
  const loadInitialDriveData = useCallback(
    async (token: string) => {
      try {
        const candidates = await findFundosFolders(token);
        setDetectedFolders(candidates);

        if (candidates.length > 0) {
          const selected = candidates[0];
          setCurrentRootFolder(selected);
          await scanFolder(selected, token, true);
        } else {
          setIsFolderPickerOpen(true);
        }
      } catch (err: unknown) {
        console.error('Falha ao procurar pasta FUNDOS:', err);
        setIsFolderPickerOpen(true);
      }
    },
    [scanFolder, setCurrentRootFolder],
  );

  // Auto discover FUNDOS folder if user is logged in, has access token, but has no cached videos
  useEffect(() => {
    if (accessToken && !currentRootFolder && videos.length === 0 && !isScanning && !isHydrating) {
      loadInitialDriveData(accessToken);
    }
  }, [accessToken, currentRootFolder, videos.length, isScanning, isHydrating, loadInitialDriveData]);

  // Refresh current folder
  const handleRefresh = async () => {
    let token = accessToken;
    if (!token) {
      try {
        const res = await handleSignIn();
        token = res?.accessToken || null;
      } catch {
        return;
      }
    }

    if (!token) return;

    if (currentRootFolder) {
      await scanFolder(currentRootFolder, token, true);
    } else {
      await loadInitialDriveData(token);
    }
  };

  // Custom folder search in modal
  const handleCustomFolderSearch = async (folderName: string) => {
    let token = accessToken;
    if (!token) {
      const res = await handleSignIn();
      token = res?.accessToken || null;
    }
    if (!token) throw new Error('Não autenticado com o Google Drive');

    const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains '${folderName.replace(/'/g, "\\'")}'`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      query,
    )}&fields=files(id,name,parents)&pageSize=20&supportsAllDrives=true&includeItemsFromAllDrives=true`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) throw new Error('Erro ao buscar pastas');

    const data = await res.json();
    const found: DriveFolder[] = (data.files || []).map(
      (f: { id: string; name: string; parents?: string[] }) => ({
        id: f.id,
        name: f.name,
        parentId: f.parents?.[0],
        path: f.name,
      }),
    );

    if (found.length === 0) {
      throw new Error(`Nenhuma pasta encontrada com "${folderName}".`);
    }

    setDetectedFolders(found);
  };

  // Grid preferences handlers (syncs to SQLite)
  const handleItemsPerPageChange = (newCount: number) => {
    setItemsPerPage(newCount);
    setCurrentPage(1);
    api.setPreferences({ itemsPerPage: newCount, density: gridDensity }).catch(console.warn);
  };

  const handleGridDensityChange = (newDensity: 'compact' | 'normal' | 'large') => {
    setGridDensity(newDensity);
    api.setPreferences({ itemsPerPage, density: newDensity }).catch(console.warn);
  };

  // Extract top keywords for filter chips
  const topTags = useMemo(() => {
    return extractTopVideoTags(videos, 14);
  }, [videos]);

  // Filter and sort videos
  const filteredVideos = useMemo(() => {
    return filterAndSortVideos(
      videos,
      searchQuery,
      selectedResolution,
      selectedFolderId,
      sortBy,
      selectedTag,
      showOnlyFavorites,
      favorites,
    );
  }, [
    videos,
    searchQuery,
    selectedResolution,
    selectedFolderId,
    sortBy,
    selectedTag,
    showOnlyFavorites,
    favorites,
  ]);

  // Toggle collapse for grouped sections
  const toggleCollapseGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  // Grouped videos when grouping is active
  const videoGroups = useMemo(() => {
    if (groupBy === 'theme') return groupVideosByCleanTheme(filteredVideos);
    if (groupBy === 'folder') return groupVideosByFolder(filteredVideos);
    if (groupBy === 'resolution') return groupVideosByResolution(filteredVideos);
    return [];
  }, [filteredVideos, groupBy]);

  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    selectedResolution,
    selectedFolderId,
    sortBy,
    selectedTag,
    showOnlyFavorites,
    itemsPerPage,
  ]);

  // Paginated slice
  const paginatedVideos = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredVideos.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredVideos, currentPage, itemsPerPage]);

  const handlePageChange = (newPage: number) => {
    setCurrentPage(newPage);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Resolution counts calculated directly from Pipeline formats
  const resolutionCounts = useMemo(() => {
    const counts: Record<ResolutionCategory, number> = {
      all: videos.length,
      '1080P': 0,
      '4K': 0,
      'ULTRAWIDE': 0,
      'SUPER_ULTRAWIDE': 0,
      'TRIPLE_ULTRAWIDE': 0,
      '9:16': 0,
      '1:1': 0,
      '4:3': 0,
      ultrawide: 0,
      '4k': 0,
      '1440p': 0,
      '1080p': 0,
      '720p': 0,
      vertical: 0,
    };

    for (const v of videos) {
      const res = getPipelineResolution(v);
      if (res === '1080P') counts['1080P']++;
      else if (res === '4K') counts['4K']++;
      else if (res === 'SUPER_ULTRAWIDE') counts['SUPER_ULTRAWIDE']++;
      else if (res === 'TRIPLE_ULTRAWIDE') counts['TRIPLE_ULTRAWIDE']++;
      else if (res === 'ULTRAWIDE') counts['ULTRAWIDE']++;

      if (v.isVertical || res === '9:16' || res === 'VERTICAL') {
        counts['9:16']++;
        counts.vertical++;
      }
      if (v.isSquare || res === '1:1' || res === 'QUADRADO') {
        counts['1:1']++;
      }
      if (v.is4_3 || res === '4:3') {
        counts['4:3']++;
      }

      // Suporte legado
      if (v.isUltrawide) counts.ultrawide++;
      if (v.is4K) counts['4k']++;
      if (v.is1080p) counts['1080p']++;
      if (v.is1440p) counts['1440p']++;
      if (v.is720p) counts['720p']++;
    }

    return counts;
  }, [videos]);

  // Total size of all videos
  const totalSizeBytes = useMemo(() => {
    return videos.reduce((acc, v) => acc + (v.sizeBytes || 0), 0);
  }, [videos]);

  // Formatted last sync label for cache
  const lastSyncFormatted = useMemo(() => {
    if (!lastSyncTime) return null;
    const diffMinutes = Math.floor((Date.now() - lastSyncTime) / 60000);
    if (diffMinutes < 1) return 'SQLite: sincronizado agora';
    if (diffMinutes < 60) return `SQLite (${diffMinutes}m atrás)`;
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) return `SQLite (${diffHours}h atrás)`;
    return 'SQLite salvo';
  }, [lastSyncTime]);

  // Modal navigation index
  const activeVideoIndex = useMemo(() => {
    if (!activeVideo) return -1;
    return filteredVideos.findIndex((v) => v.id === activeVideo.id);
  }, [activeVideo, filteredVideos]);

  const handleNextVideo = () => {
    if (activeVideoIndex >= 0 && activeVideoIndex < filteredVideos.length - 1) {
      setActiveVideo(filteredVideos[activeVideoIndex + 1]);
    }
  };

  const handlePrevVideo = () => {
    if (activeVideoIndex > 0) {
      setActiveVideo(filteredVideos[activeVideoIndex - 1]);
    }
  };

  // Grid density classes
  const gridClasses = useMemo(() => {
    switch (gridDensity) {
      case 'compact':
        return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-3';
      case 'large':
        return 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6';
      case 'normal':
      default:
        return 'grid-cols-1 min-[480px]:grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4';
    }
  }, [gridDensity]);

  // If user is not authenticated at all, show Login view
  if (!user) {
    if (isAuthChecking || isHydrating) {
      return (
        <div className="min-h-screen bg-zinc-950 flex flex-col items-center justify-center text-zinc-400 gap-3">
          <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          <p className="text-xs font-mono">Carregando galeria do Google Drive...</p>
        </div>
      );
    }
    return (
      <LoginView
        onSignIn={handleSignIn}
        isLoading={isLoggingIn}
        error={authError}
      />
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col selection:bg-blue-600 selection:text-white">
      {/* Top Header */}
      <Header
        user={user}
        currentFolder={currentRootFolder}
        totalVideos={videos.length}
        filteredCount={filteredVideos.length}
        totalSizeFormatted={formatBytes(totalSizeBytes)}
        isScanning={isScanning}
        onRefresh={handleRefresh}
        onOpenFolderPicker={() => setIsFolderPickerOpen(true)}
        onLogout={handleLogout}
        lastSyncFormatted={lastSyncFormatted}
        hasLiveToken={!!accessToken}
        onConnectToken={handleSignIn}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        ndiPlaylistCount={ndiPlaylist.length}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
      />

      {/* Session Expired / Reconnect Banner */}
      {isTokenExpired && (
        <div className="bg-gradient-to-r from-amber-950/95 via-yellow-950/90 to-amber-950/95 border-b border-amber-500/50 px-4 md:px-8 py-3 text-xs text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sticky top-[57px] z-20 backdrop-blur-md shadow-xl animate-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/30">
              <AlertTriangle className="w-4 h-4 animate-pulse" />
            </div>
            <div>
              <p className="font-semibold text-amber-100 text-sm">
                Sessão do Google Drive expirada
              </p>
              <p className="text-amber-300/80 text-[11px] mt-0.5">
                {expiredReason || 'Seus vídeos em cache continuam salvos, mas a transmissão no OBS, sincronização e novos downloads exigem reconectar o Google Drive.'}
              </p>
            </div>
          </div>
          <button
            onClick={handleSignIn}
            disabled={isLoggingIn}
            className="cursor-pointer shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs transition-colors shadow-md shadow-amber-500/20 disabled:opacity-60"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{isLoggingIn ? 'Reconectando...' : 'Reconectar Google Drive'}</span>
          </button>
        </div>
      )}

      {/* Main Flex Workspace (Sidebar + Content View) */}
      <div className="flex-1 flex w-full min-w-0">
        <Sidebar
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          ndiPlaylistCount={ndiPlaylist.length}
          currentFolder={currentRootFolder}
          onOpenFolderPicker={() => setIsFolderPickerOpen(true)}
          folders={subfolders}
          selectedFolderId={selectedFolderId}
          onSelectFolder={setSelectedFolderId}
          selectedResolution={selectedResolution}
          onSelectResolution={setSelectedResolution}
          resolutionCounts={resolutionCounts}
          showOnlyFavorites={showOnlyFavorites}
          onToggleFavorites={() => setShowOnlyFavorites((prev) => !prev)}
          favoritesCount={favorites.size}
          groupBy={groupBy}
          onGroupByChange={setGroupBy}
          sortBy={sortBy}
          onSortChange={setSortBy}
          gridDensity={gridDensity}
          onGridDensityChange={handleGridDensityChange}
          topTags={topTags}
          selectedTag={selectedTag}
          onSelectTag={setSelectedTag}
          totalVideos={videos.length}
          totalSizeFormatted={formatBytes(totalSizeBytes)}
          lastSyncFormatted={lastSyncFormatted}
          isScanning={isScanning}
          onRefresh={handleRefresh}
          user={user}
          hasLiveToken={!!accessToken}
          onConnectToken={handleSignIn}
          onLogout={handleLogout}
        />

        <div className="flex-1 min-w-0 flex flex-col">
          {/* View Switcher: OBS Live Studio vs Main Gallery */}
          {activeTab === 'ndi-studio' ? (
            <LiveStudio
              playlist={ndiPlaylist}
              onUpdatePlaylist={setNdiPlaylist}
              groups={videoGroups}
              allVideos={videos}
              favorites={favorites}
              accessToken={accessToken}
              onConnectToken={handleSignIn}
              onBackToGallery={() => setActiveTab('gallery')}
            />
          ) : (
            <>
              {/* Filter and Control Bar */}
              <FilterBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            selectedResolution={selectedResolution}
            onSelectResolution={setSelectedResolution}
            folders={subfolders}
            selectedFolderId={selectedFolderId}
            onSelectFolder={setSelectedFolderId}
            sortBy={sortBy}
            onSortChange={setSortBy}
            resolutionCounts={resolutionCounts}
            gridDensity={gridDensity}
            onGridDensityChange={handleGridDensityChange}
            showOnlyFavorites={showOnlyFavorites}
            onToggleFavorites={() => setShowOnlyFavorites((prev) => !prev)}
            favoritesCount={favorites.size}
            topTags={topTags}
            selectedTag={selectedTag}
            onSelectTag={setSelectedTag}
            groupBy={groupBy}
            onGroupByChange={setGroupBy}
            videos={videos}
          />

          {/* Scanning status banner */}
          {isScanning && (
            <div className="bg-blue-950/40 border-b border-blue-800/40 px-4 py-2.5 flex items-center justify-center gap-3 text-xs text-blue-300 animate-in fade-in">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-400" />
              <span className="font-medium">
                {scanStatusMessage || 'Sincronizando com o Google Drive...'}
              </span>
            </div>
          )}

          {/* Error alert banner */}
          {scanError && (
            <div className="bg-red-950/50 border-b border-red-800/50 px-4 py-3 text-center text-xs text-red-300 flex items-center justify-center gap-2">
              <span>{scanError}</span>
              <button
                onClick={handleRefresh}
                className="cursor-pointer underline text-red-200 hover:text-white font-medium ml-2"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {/* Main Video Gallery Grid */}
          <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-4 md:p-8">
            {/* Empty state: No folder chosen or searching */}
            {videos.length === 0 && !isScanning ? (
              <div className="py-20 flex flex-col items-center justify-center text-center max-w-md mx-auto">
                <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500 mb-4 shadow-inner">
                  <FolderOpen className="w-8 h-8 text-blue-400/70" />
                </div>
                <h3 className="text-lg font-semibold text-zinc-100 mb-2">
                  Nenhum vídeo carregado
                </h3>
                <p className="text-xs text-zinc-400 mb-6 leading-relaxed">
                  Não encontramos arquivos de vídeo na pasta raiz atual. Verifique se sua pasta no Google Drive se chama exatamente <strong className="text-zinc-200">FUNDOS</strong> ou selecione outra pasta.
                </p>
                <div className="flex gap-3">
                  <button
                    onClick={() => setIsFolderPickerOpen(true)}
                    className="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors shadow-lg shadow-blue-600/20"
                  >
                    <FolderSearch className="w-4 h-4" />
                    <span>Escolher Pasta do Drive</span>
                  </button>
                  <button
                    onClick={handleRefresh}
                    className="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Escanear Novamente</span>
                  </button>
                </div>
              </div>
            ) : filteredVideos.length === 0 && videos.length > 0 ? (
              /* Empty state: Filter returned 0 results */
              <div className="py-20 flex flex-col items-center justify-center text-center max-w-md mx-auto">
                <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500 mb-4">
                  <Filter className="w-7 h-7 text-zinc-500" />
                </div>
                <h3 className="text-base font-semibold text-zinc-100 mb-1">
                  Nenhum vídeo corresponde aos filtros
                </h3>
                <p className="text-xs text-zinc-400 mb-6">
                  {showOnlyFavorites
                    ? 'Você ainda não possui vídeos marcados como favoritos.'
                    : 'Tente redefinir a busca por texto ou alternar para outro filtro de resolução.'}
                </p>
                <button
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedResolution('all');
                    setSelectedFolderId('all');
                    setSelectedTag(null);
                    setShowOnlyFavorites(false);
                  }}
                  className="cursor-pointer px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 text-xs font-medium transition-colors"
                >
                  Limpar todos os filtros
                </button>
              </div>
            ) : (
              /* Video Grid */
              <div>
                {/* Gallery Header summary */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-2 text-xs text-zinc-400">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                    <span>
                      Exibindo <strong className="text-zinc-200">
                        {(currentPage - 1) * itemsPerPage + 1}–{Math.min(currentPage * itemsPerPage, filteredVideos.length)}
                      </strong> de <strong className="text-zinc-200">{filteredVideos.length}</strong>{' '}
                      {filteredVideos.length === 1 ? 'vídeo' : 'vídeos'}
                    </span>

                    {showOnlyFavorites && (
                      <span className="text-amber-400 font-medium bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20">
                        Apenas Favoritos
                      </span>
                    )}

                    {selectedTag && (
                      <span className="text-blue-400 font-medium bg-blue-500/10 px-2 py-0.5 rounded-md border border-blue-500/20">
                        Tema: {selectedTag}
                      </span>
                    )}

                    {selectedResolution !== 'all' && (
                      <span className="text-blue-400 font-medium">
                        Filtro: {selectedResolution.toUpperCase()}
                      </span>
                    )}
                  </div>

                  {filteredVideos.length > itemsPerPage && (
                    <span className="text-zinc-500 font-mono text-[11px]">
                      Página {currentPage} de {Math.ceil(filteredVideos.length / itemsPerPage)}
                    </span>
                  )}
                </div>

                {/* Video Cards Grid or Grouped Sections */}
                {groupBy !== 'none' ? (
                  <div className="space-y-6">
                    {videoGroups.map((group) => {
                      const isCollapsed = collapsedGroups.has(group.id);
                      return (
                        <div
                          key={group.id}
                          className="bg-zinc-900/40 border border-zinc-800/80 rounded-2xl p-4 md:p-5 transition-all"
                        >
                          {/* Group Section Header */}
                          <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80 mb-4 gap-3">
                            <div
                              onClick={() => toggleCollapseGroup(group.id)}
                              className="cursor-pointer flex items-center gap-2.5 min-w-0 select-none group"
                            >
                              <div className="p-1.5 rounded-xl bg-zinc-800 text-blue-400 group-hover:bg-blue-600/20 transition-colors">
                                {groupBy === 'theme' ? (
                                  <Tag className="w-4 h-4" />
                                ) : groupBy === 'folder' ? (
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
                                <p className="text-[11px] text-zinc-500">
                                  {groupBy === 'theme'
                                    ? 'Tema detectado no título do arquivo (após tags de resolução)'
                                    : groupBy === 'folder'
                                    ? 'Pasta no Google Drive'
                                    : 'Resolução e proporção'}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {/* Transmit this entire group via OBS Live */}
                              <button
                                onClick={() => handleTransmitGroup(group)}
                                title={`Adicionar todos os ${group.count} vídeos deste grupo à fila OBS Live`}
                                className="cursor-pointer text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-red-600/15 hover:bg-red-600/25 text-red-400 border border-red-500/30 transition-colors flex items-center gap-1.5"
                              >
                                <Radio className="w-3.5 h-3.5 animate-pulse" />
                                <span>Transmitir OBS ({group.count})</span>
                              </button>

                              {groupBy === 'theme' && group.id !== 'outros' && (
                                <button
                                  onClick={() => setSelectedTag(group.name)}
                                  className="cursor-pointer text-[11px] font-medium px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors hidden sm:inline-block"
                                >
                                  Filtrar só este
                                </button>
                              )}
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

                          {/* Video Grid within Group */}
                          {!isCollapsed && (
                            <div className={`grid ${gridClasses}`}>
                              {group.videos.map((video) => (
                                <VideoCard
                                  key={video.id}
                                  video={video}
                                  onPlay={(v) => setActiveVideo(v)}
                                  density={gridDensity}
                                  isFavorite={favorites.has(video.id)}
                                  onToggleFavorite={handleToggleFavorite}
                                  accessToken={accessToken}
                                  isInNdiPlaylist={ndiPlaylist.some((v) => v.id === video.id)}
                                  onToggleNdiPlaylist={handleToggleNdiPlaylist}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <>
                    <div className={`grid ${gridClasses}`}>
                      {paginatedVideos.map((video) => (
                        <VideoCard
                          key={video.id}
                          video={video}
                          onPlay={(v) => setActiveVideo(v)}
                          density={gridDensity}
                          isFavorite={favorites.has(video.id)}
                          onToggleFavorite={handleToggleFavorite}
                          accessToken={accessToken}
                          isInNdiPlaylist={ndiPlaylist.some((v) => v.id === video.id)}
                          onToggleNdiPlaylist={handleToggleNdiPlaylist}
                        />
                      ))}
                    </div>

                    {/* Pagination Controls */}
                    <Pagination
                      currentPage={currentPage}
                      totalItems={filteredVideos.length}
                      itemsPerPage={itemsPerPage}
                      onPageChange={handlePageChange}
                      onItemsPerPageChange={handleItemsPerPageChange}
                    />
                  </>
                )}
              </div>
            )}
          </main>
        </>
      )}

          {/* Minimal Footer */}
          <footer className="border-t border-zinc-800/80 py-4 px-6 text-center text-xs text-zinc-600">
            Galeria de Vídeos FUNDOS - Google Drive API v3 - Conexão criptografada
          </footer>
        </div>
      </div>

      {/* Floating OBS Live Bar (when in gallery mode with items in queue) */}
      {activeTab === 'gallery' && ndiPlaylist.length > 0 && (
        <div className="fixed bottom-4 sm:bottom-6 right-4 sm:right-6 z-40 bg-zinc-900/95 border border-red-500/40 rounded-2xl p-2.5 sm:p-3 shadow-2xl flex items-center gap-2.5 sm:gap-3 backdrop-blur-md animate-in slide-in-from-bottom-5 max-w-[calc(100vw-2rem)]">
          <div className="w-8 h-8 rounded-xl bg-red-600 text-white flex items-center justify-center shadow-md shadow-red-600/30 shrink-0">
            <Radio className="w-4 h-4 animate-pulse" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-100 truncate">
              {ndiPlaylist.length} {ndiPlaylist.length === 1 ? 'vídeo na Fila OBS' : 'vídeos na Fila OBS'}
            </p>
            <p className="text-[10px] text-zinc-400 truncate">Pronto para transmissão ao vivo</p>
          </div>
          <button
            onClick={() => setActiveTab('ndi-studio')}
            className="cursor-pointer shrink-0 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors ml-1 sm:ml-2"
          >
            Abrir Estúdio OBS
          </button>
        </div>
      )}

      {/* Modal Video Player & Inspector */}
      {activeVideo && (
        <VideoPlayerModal
          video={activeVideo}
          onClose={() => setActiveVideo(null)}
          onNext={handleNextVideo}
          onPrev={handlePrevVideo}
          hasNext={activeVideoIndex >= 0 && activeVideoIndex < filteredVideos.length - 1}
          hasPrev={activeVideoIndex > 0}
          currentIndex={activeVideoIndex}
          totalCount={filteredVideos.length}
          accessToken={accessToken || ''}
          isFavorite={favorites.has(activeVideo.id)}
          onToggleFavorite={handleToggleFavorite}
        />
      )}

      {/* Modal Folder Picker */}
      <FolderSelectorModal
        isOpen={isFolderPickerOpen}
        onClose={() => setIsFolderPickerOpen(false)}
        detectedFolders={detectedFolders}
        currentFolder={currentRootFolder}
        onSelectFolder={(folder) => {
          setCurrentRootFolder(folder);
          if (accessToken) {
            scanFolder(folder, accessToken, true);
          } else {
            handleSignIn().then((res) => {
              if (res?.accessToken) scanFolder(folder, res.accessToken, true);
            });
          }
        }}
        onCustomSearch={handleCustomFolderSearch}
      />
    </div>
  );
}
