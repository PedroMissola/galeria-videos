import React, { useState } from 'react';
import {
  Film,
  Radio,
  Folder,
  FolderSearch,
  Star,
  RefreshCw,
  SlidersHorizontal,
  Layers,
  LayoutGrid,
  Grid3X3,
  Grid2X2,
  HardDrive,
  Database,
  LogOut,
  KeyRound,
  X,
  ChevronDown,
  ChevronRight,
  Tag,
  Monitor,
  Flame,
  Check,
  Video,
} from 'lucide-react';
import type { DriveFolder, DriveVideo, ResolutionCategory, SortOption } from '../types';
import type { VideoTag } from '../services/tags';
import type { AppUser } from '../services/auth';
import type { GroupByOption } from './FilterBar';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  // Navigation
  activeTab: 'gallery' | 'ndi-studio';
  onTabChange: (tab: 'gallery' | 'ndi-studio') => void;
  ndiPlaylistCount: number;
  // Folders & Drive
  currentFolder: DriveFolder | null;
  onOpenFolderPicker: () => void;
  folders: DriveFolder[];
  selectedFolderId: string;
  onSelectFolder: (folderId: string) => void;
  // Formats / Resolutions
  selectedResolution: ResolutionCategory;
  onSelectResolution: (res: ResolutionCategory) => void;
  resolutionCounts: Record<ResolutionCategory, number>;
  // Favorites
  showOnlyFavorites: boolean;
  onToggleFavorites: () => void;
  favoritesCount: number;
  // Grouping & Sorting
  groupBy: GroupByOption;
  onGroupByChange: (groupBy: GroupByOption) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  // Grid Density
  gridDensity: 'compact' | 'normal' | 'large';
  onGridDensityChange: (density: 'compact' | 'normal' | 'large') => void;
  // Top Tags / Themes
  topTags: VideoTag[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  // Total stats
  totalVideos: number;
  totalSizeFormatted: string;
  lastSyncFormatted?: string | null;
  isScanning: boolean;
  onRefresh: () => void;
  // User & Auth
  user: AppUser | null;
  hasLiveToken: boolean;
  onConnectToken?: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  onClose,
  activeTab,
  onTabChange,
  ndiPlaylistCount,
  currentFolder,
  onOpenFolderPicker,
  folders,
  selectedFolderId,
  onSelectFolder,
  selectedResolution,
  onSelectResolution,
  resolutionCounts,
  showOnlyFavorites,
  onToggleFavorites,
  favoritesCount,
  groupBy,
  onGroupByChange,
  sortBy,
  onSortChange,
  gridDensity,
  onGridDensityChange,
  topTags,
  selectedTag,
  onSelectTag,
  totalVideos,
  totalSizeFormatted,
  lastSyncFormatted,
  isScanning,
  onRefresh,
  user,
  hasLiveToken,
  onConnectToken,
  onLogout,
}) => {
  const [foldersExpanded, setFoldersExpanded] = useState(true);
  const [resolutionsExpanded, setResolutionsExpanded] = useState(true);
  const [themesExpanded, setThemesExpanded] = useState(false);
  const [displayExpanded, setDisplayExpanded] = useState(true);

  const resolutions: { id: ResolutionCategory; label: string; badge: string; color: string }[] = [
    { id: 'all', label: 'Todos os formatos', badge: 'TODOS', color: 'bg-zinc-800 text-zinc-300' },
    { id: '1080P', label: '1080P Full HD (16:9)', badge: '16:9', color: 'bg-blue-500/20 text-blue-300' },
    { id: '9:16', label: 'Vertical (9:16)', badge: '9:16', color: 'bg-emerald-500/20 text-emerald-300' },
    { id: '1:1', label: 'Quadrado (1:1)', badge: '1:1', color: 'bg-teal-500/20 text-teal-300' },
    { id: '4:3', label: 'Standard (4:3)', badge: '4:3', color: 'bg-cyan-500/20 text-cyan-300' },
    { id: '4K', label: '4K UHD (3840×2160)', badge: '4K', color: 'bg-amber-500/20 text-amber-300' },
    { id: 'ULTRAWIDE', label: 'Ultrawide (21:9)', badge: '21:9', color: 'bg-purple-500/20 text-purple-300' },
    { id: 'SUPER_ULTRAWIDE', label: 'Super Ultrawide (32:9)', badge: '32:9', color: 'bg-indigo-500/20 text-indigo-300' },
    { id: 'TRIPLE_ULTRAWIDE', label: 'Triple Ultrawide (48:9)', badge: '48:9', color: 'bg-fuchsia-500/20 text-fuchsia-300' },
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full overflow-y-auto scrollbar-thin select-none">
      {/* Top Header / App Branding */}
      <div className="p-4 border-b border-zinc-800/80 flex items-center justify-between gap-3 sticky top-0 bg-zinc-950/95 backdrop-blur-md z-10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20 shrink-0">
            <Film className="w-4 h-4" />
          </div>
          <div>
            <h1 className="font-bold text-zinc-100 tracking-tight text-sm">GALERIA FUNDOS</h1>
            <p className="text-[10px] text-zinc-400 font-mono">Google Drive & OBS Studio</p>
          </div>
        </div>

        {/* Mobile close button */}
        <button
          onClick={onClose}
          className="cursor-pointer lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
          title="Fechar Menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-4 space-y-6 flex-1">
        {/* Navigation Tabs (Galeria vs OBS Live Studio) */}
        <div>
          <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider mb-2 px-1">
            Navegação
          </p>
          <div className="grid grid-cols-2 gap-1.5 bg-zinc-900/90 border border-zinc-800/90 p-1 rounded-xl">
            <button
              onClick={() => {
                onTabChange('gallery');
                onClose();
              }}
              className={`cursor-pointer py-2 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                activeTab === 'gallery'
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span>Galeria</span>
            </button>

            <button
              onClick={() => {
                onTabChange('ndi-studio');
                onClose();
              }}
              className={`cursor-pointer py-2 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all relative ${
                activeTab === 'ndi-studio'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
              }`}
            >
              <Radio className={`w-3.5 h-3.5 shrink-0 ${ndiPlaylistCount > 0 ? 'text-emerald-300 animate-pulse' : ''}`} />
              <span>Estúdio OBS</span>
              {ndiPlaylistCount > 0 && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold bg-white/20 text-white">
                  {ndiPlaylistCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Current Root Folder Card */}
        <div>
          <div className="flex items-center justify-between mb-2 px-1">
            <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">
              Pasta Raiz
            </p>
            <button
              onClick={() => {
                onOpenFolderPicker();
                onClose();
              }}
              className="cursor-pointer text-[11px] text-blue-400 hover:text-blue-300 font-medium inline-flex items-center gap-1"
            >
              <FolderSearch className="w-3 h-3" />
              <span>Trocar</span>
            </button>
          </div>

          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-xl p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-lg bg-blue-500/15 text-blue-400 border border-blue-500/20 shrink-0">
                <Folder className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-200 truncate">
                  {currentFolder ? currentFolder.name : 'FUNDOS'}
                </p>
                <p className="text-[10px] text-zinc-400 truncate">
                  {currentFolder ? currentFolder.path : 'Google Drive'}
                </p>
              </div>
            </div>

            <button
              onClick={onRefresh}
              disabled={isScanning}
              title="Sincronizar vídeos desta pasta"
              className="cursor-pointer p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-colors disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin text-blue-400' : ''}`} />
            </button>
          </div>
        </div>

        {/* Quick Filters: Favorites */}
        <div>
          <button
            onClick={() => {
              onToggleFavorites();
              onClose();
            }}
            className={`cursor-pointer w-full flex items-center justify-between p-2.5 rounded-xl border text-xs font-medium transition-all ${
              showOnlyFavorites
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 font-semibold shadow-sm'
                : 'bg-zinc-900/60 border-zinc-800/80 text-zinc-300 hover:bg-zinc-850 hover:text-white'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Star className={`w-4 h-4 ${showOnlyFavorites ? 'fill-current text-amber-400' : 'text-amber-400/80'}`} />
              <span>Apenas Favoritos</span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                showOnlyFavorites ? 'bg-amber-500 text-zinc-950 font-bold' : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {favoritesCount}
            </span>
          </button>
        </div>

        {/* Formats & Aspect Ratios */}
        <div>
          <div
            onClick={() => setResolutionsExpanded((prev) => !prev)}
            className="cursor-pointer flex items-center justify-between mb-2 px-1 group"
          >
            <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider group-hover:text-zinc-300 transition-colors">
              Formatos & Proporções
            </p>
            <button className="text-zinc-500 group-hover:text-zinc-300 transition-colors">
              {resolutionsExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>

          {resolutionsExpanded && (
            <div className="space-y-1">
              {resolutions.map((res) => {
                const isActive = !showOnlyFavorites && selectedResolution === res.id;
                const count = resolutionCounts[res.id] ?? 0;

                return (
                  <button
                    key={res.id}
                    onClick={() => {
                      if (showOnlyFavorites) onToggleFavorites();
                      onSelectResolution(res.id);
                      onClose();
                    }}
                    className={`cursor-pointer w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-all ${
                      isActive
                        ? 'bg-blue-600 text-white font-semibold shadow-sm'
                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/80'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span className={`text-[9px] font-mono px-1.5 py-0.2 rounded font-bold ${isActive ? 'bg-white/20 text-white' : res.color}`}>
                        {res.badge}
                      </span>
                      <span className="truncate">{res.label}</span>
                    </div>
                    <span className={`text-[10px] font-mono ml-2 ${isActive ? 'text-blue-100 font-bold' : 'text-zinc-500'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Subfolders list */}
        {folders.length > 0 && (
          <div>
            <div
              onClick={() => setFoldersExpanded((prev) => !prev)}
              className="cursor-pointer flex items-center justify-between mb-2 px-1 group"
            >
              <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider group-hover:text-zinc-300 transition-colors">
                Subpastas ({folders.length})
              </p>
              <button className="text-zinc-500 group-hover:text-zinc-300 transition-colors">
                {foldersExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
            </div>

            {foldersExpanded && (
              <div className="space-y-1 max-h-56 overflow-y-auto scrollbar-thin pr-1">
                <button
                  onClick={() => {
                    onSelectFolder('all');
                    onClose();
                  }}
                  className={`cursor-pointer w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-all ${
                    selectedFolderId === 'all'
                      ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/80'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <Folder className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span className="truncate">Todas as subpastas</span>
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500">{totalVideos}</span>
                </button>

                {folders.map((f) => {
                  const isSelected = selectedFolderId === f.id;
                  return (
                    <button
                      key={f.id}
                      onClick={() => {
                        onSelectFolder(f.id);
                        onClose();
                      }}
                      className={`cursor-pointer w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-all ${
                        isSelected
                          ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30 font-semibold'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/80'
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <Folder className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate" title={f.path}>{f.name}</span>
                      </div>
                      {f.videoCount !== undefined && (
                        <span className="text-[10px] font-mono text-zinc-500 ml-1.5 shrink-0">
                          {f.videoCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Top recurring tags / themes */}
        {topTags.length > 0 && (
          <div>
            <div
              onClick={() => setThemesExpanded((prev) => !prev)}
              className="cursor-pointer flex items-center justify-between mb-2 px-1 group"
            >
              <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider group-hover:text-zinc-300 transition-colors flex items-center gap-1.5">
                <Flame className="w-3 h-3 text-blue-400" />
                <span>Nomes Recorrentes</span>
              </p>
              <button className="text-zinc-500 group-hover:text-zinc-300 transition-colors">
                {themesExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
            </div>

            {themesExpanded && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {selectedTag && (
                  <button
                    onClick={() => {
                      onSelectTag(null);
                      onClose();
                    }}
                    className="cursor-pointer px-2 py-1 rounded-md bg-zinc-800 text-zinc-200 text-[10px] font-semibold border border-zinc-700 flex items-center gap-1"
                  >
                    <span>Limpar tema</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
                {topTags.slice(0, 16).map((t) => {
                  const isTagActive = selectedTag?.toLowerCase() === t.tag.toLowerCase();
                  return (
                    <button
                      key={t.tag}
                      onClick={() => {
                        onSelectTag(isTagActive ? null : t.tag);
                        onClose();
                      }}
                      className={`cursor-pointer px-2 py-0.8 rounded-md text-[10px] font-medium transition-all ${
                        isTagActive
                          ? 'bg-blue-600 text-white font-semibold shadow-sm'
                          : 'bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-850'
                      }`}
                    >
                      <span>{t.tag}</span>
                      <span className="text-[9px] opacity-70 ml-1 font-mono">({t.count})</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Display Controls: Grouping, Sorting, Grid Density */}
        <div>
          <div
            onClick={() => setDisplayExpanded((prev) => !prev)}
            className="cursor-pointer flex items-center justify-between mb-2 px-1 group"
          >
            <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider group-hover:text-zinc-300 transition-colors">
              Exibição & Grade
            </p>
            <button className="text-zinc-500 group-hover:text-zinc-300 transition-colors">
              {displayExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>

          {displayExpanded && (
            <div className="space-y-3 pt-1">
              {/* Density Grid Toggle */}
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Densidade da Grade</label>
                <div className="grid grid-cols-3 gap-1.5 bg-zinc-900 p-1 rounded-xl border border-zinc-800">
                  <button
                    onClick={() => onGridDensityChange('compact')}
                    className={`cursor-pointer py-1.5 px-2 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-all ${
                      gridDensity === 'compact' ? 'bg-zinc-800 text-white shadow-sm' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Grid3X3 className="w-3.5 h-3.5" />
                    <span>Compacta</span>
                  </button>

                  <button
                    onClick={() => onGridDensityChange('normal')}
                    className={`cursor-pointer py-1.5 px-2 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-all ${
                      gridDensity === 'normal' ? 'bg-zinc-800 text-white shadow-sm' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Padrão</span>
                  </button>

                  <button
                    onClick={() => onGridDensityChange('large')}
                    className={`cursor-pointer py-1.5 px-2 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-all ${
                      gridDensity === 'large' ? 'bg-zinc-800 text-white shadow-sm' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Grid2X2 className="w-3.5 h-3.5" />
                    <span>Expandida</span>
                  </button>
                </div>
              </div>

              {/* Grouping */}
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Agrupamento</label>
                <select
                  value={groupBy}
                  onChange={(e) => {
                    onGroupByChange(e.target.value as GroupByOption);
                    onClose();
                  }}
                  className="cursor-pointer w-full bg-zinc-900 border border-zinc-800 rounded-xl px-2.5 py-2 text-zinc-200 text-xs focus:outline-none focus:border-blue-500"
                >
                  <option value="none">Sem agrupamento</option>
                  <option value="theme">Agrupar por Nomes / Temas</option>
                  <option value="folder">Agrupar por Subpasta</option>
                  <option value="resolution">Agrupar por Resolução</option>
                </select>
              </div>

              {/* Sorting */}
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Ordem dos Vídeos</label>
                <select
                  value={sortBy}
                  onChange={(e) => {
                    onSortChange(e.target.value as SortOption);
                    onClose();
                  }}
                  className="cursor-pointer w-full bg-zinc-900 border border-zinc-800 rounded-xl px-2.5 py-2 text-zinc-200 text-xs focus:outline-none focus:border-blue-500"
                >
                  <option value="upload-newest">Upload: Mais recente</option>
                  <option value="upload-oldest">Upload: Mais antigo</option>
                  <option value="name-asc">Nome: A até Z</option>
                  <option value="name-desc">Nome: Z até A</option>
                  <option value="resolution-desc">Resolução: Maior (4K / 21:9)</option>
                  <option value="resolution-asc">Resolução: Menor</option>
                  <option value="size-desc">Tamanho do arquivo</option>
                  <option value="duration-desc">Duração do vídeo</option>
                </select>
              </div>
            </div>
          )}
        </div>

        {/* Library Stats */}
        <div className="bg-zinc-900/40 border border-zinc-800/60 rounded-xl p-3 space-y-2 text-xs text-zinc-400">
          <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">
            Estatísticas da Biblioteca
          </p>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Video className="w-3.5 h-3.5 text-blue-400" />
              <span>Vídeos indexados:</span>
            </span>
            <strong className="text-zinc-200 font-mono">{totalVideos}</strong>
          </div>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
              <span>Tamanho total:</span>
            </span>
            <strong className="text-zinc-200 font-mono">{totalSizeFormatted}</strong>
          </div>
          {lastSyncFormatted && (
            <div className="flex items-center justify-between pt-1 border-t border-zinc-800/60">
              <span className="flex items-center gap-1.5 text-emerald-400">
                <Database className="w-3.5 h-3.5" />
                <span>Status SQLite:</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-300">{lastSyncFormatted}</span>
            </div>
          )}
        </div>
      </div>

      {/* User Account / Footer */}
      {user && (
        <div className="p-4 border-t border-zinc-800/80 bg-zinc-950/95 sticky bottom-0 z-10 space-y-2">
          {!hasLiveToken && onConnectToken && (
            <button
              onClick={() => {
                onConnectToken();
                onClose();
              }}
              className="cursor-pointer w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs transition-colors shadow-md shadow-amber-500/20"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Reconectar Google Drive</span>
            </button>
          )}

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {user.picture ? (
                <img
                  src={user.picture}
                  alt={user.name || 'Usuário'}
                  className="w-8 h-8 rounded-full ring-1 ring-zinc-700 object-cover shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-blue-600/30 text-blue-300 flex items-center justify-center text-xs font-semibold shrink-0">
                  {user.name ? user.name[0].toUpperCase() : 'U'}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-medium text-zinc-200 leading-none truncate">
                  {user.name || 'Google Drive'}
                </p>
                <p className="text-[10px] text-zinc-500 leading-tight truncate mt-0.5">
                  {user.email}
                </p>
              </div>
            </div>

            <button
              onClick={() => {
                onLogout();
                onClose();
              }}
              title="Sair da conta"
              className="cursor-pointer p-2 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-zinc-900 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar (collapsible) */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 border-r border-zinc-800/80 bg-zinc-950/80 backdrop-blur-md transition-all duration-300 ${
          isOpen ? 'w-72' : 'w-0 overflow-hidden border-r-0'
        }`}
      >
        {isOpen && sidebarContent}
      </aside>

      {/* Mobile Slide-over Drawer */}
      {isOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm transition-opacity animate-in fade-in"
            onClick={onClose}
          />

          {/* Drawer Body */}
          <div className="relative z-10 w-80 max-w-[85vw] h-full bg-zinc-950 border-r border-zinc-800 shadow-2xl flex flex-col animate-in slide-in-from-left duration-200">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
};
