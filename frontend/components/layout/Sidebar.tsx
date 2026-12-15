import React, { useState } from 'react';
import {
  Film,
  Radio,
  Folder,
  RefreshCw,
  LayoutGrid,
  Star,
  LogOut,
  KeyRound,
  X,
  ChevronDown,
  ChevronRight,
  Unplug,
  BarChart3,
  Activity,
} from 'lucide-react';
import type { DriveFolder } from '../../types';
import type { VideoTag } from '../../services/tags';
import type { AppUser } from '../../services/auth';
import type { AppTab } from '../../hooks/useCatalogQuery';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  showOnlyFavorites: boolean;
  favoritesCount: number;
  onSelectGallery: () => void;
  onSelectFavorites: () => void;
  ndiPlaylistCount: number;
  currentFolder: DriveFolder | null;
  onOpenFolderPicker: () => void;
  folders: DriveFolder[];
  selectedFolderId: string;
  onSelectFolder: (folderId: string) => void;
  topTags: VideoTag[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  totalVideos: number;
  isScanning: boolean;
  onRefresh: () => void;
  onCancelScan?: () => void;
  user: AppUser | null;
  driveConnected: boolean;
  onConnectDrive?: () => void;
  onDisconnectDrive?: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  onClose,
  activeTab,
  onTabChange,
  showOnlyFavorites,
  favoritesCount,
  onSelectGallery,
  onSelectFavorites,
  ndiPlaylistCount,
  currentFolder,
  onOpenFolderPicker,
  folders,
  selectedFolderId,
  onSelectFolder,
  topTags,
  selectedTag,
  onSelectTag,
  totalVideos,
  isScanning,
  onRefresh,
  onCancelScan,
  user,
  driveConnected,
  onConnectDrive,
  onDisconnectDrive,
  onLogout,
}) => {
  const [foldersExpanded, setFoldersExpanded] = useState(true);
  const [themesExpanded, setThemesExpanded] = useState(true);

  const isGalleryActive = activeTab === 'gallery' && !showOnlyFavorites;
  const isFavoritesActive = activeTab === 'gallery' && showOnlyFavorites;
  const isStudioActive = activeTab === 'ndi-studio';
  const isAnalyticsActive = activeTab === 'analytics';
  const isSystemActive = activeTab === 'system';

  const sidebarContent = (
    <div className="flex flex-col h-full overflow-y-auto scrollbar-thin select-none bg-neutral-950">
      {/* Brand */}
      <div className="px-4 py-4 border-b border-neutral-900 flex items-center justify-between gap-2 sticky top-0 bg-neutral-950 z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-neutral-900 border border-neutral-800 flex items-center justify-center text-white shrink-0">
            <Film className="w-3.5 h-3.5" />
          </div>
          <h1 className="font-semibold text-white tracking-tight text-sm truncate">FUNDOS</h1>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer lg:hidden p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
          title="Fechar menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 space-y-5 flex-1">
        {/* Primary Navigation */}
        <nav className="space-y-1">
          <button
            type="button"
            onClick={() => {
              onSelectGallery();
              onClose();
            }}
            className={`cursor-pointer w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors ${
              isGalleryActive
                ? 'bg-white text-black font-medium'
                : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span>Galeria</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectFavorites();
              onClose();
            }}
            className={`cursor-pointer w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors ${
              isFavoritesActive
                ? 'bg-white text-black font-medium'
                : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Star className={`w-3.5 h-3.5 shrink-0 ${isFavoritesActive ? 'fill-current' : ''}`} />
              <span>Favoritos</span>
            </span>
            {favoritesCount > 0 && (
              <span
                className={`text-[10px] font-mono ${
                  isFavoritesActive ? 'text-neutral-700' : 'text-neutral-500'
                }`}
              >
                {favoritesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onTabChange('ndi-studio');
              onClose();
            }}
            className={`cursor-pointer w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors ${
              isStudioActive
                ? 'bg-white text-black font-medium'
                : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Radio className="w-3.5 h-3.5 shrink-0" />
              <span>Estúdio OBS</span>
            </span>
            {ndiPlaylistCount > 0 && (
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                  isStudioActive
                    ? 'bg-black/10 text-black'
                    : 'bg-neutral-900 text-neutral-300 border border-neutral-800'
                }`}
              >
                {ndiPlaylistCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onTabChange('analytics');
              onClose();
            }}
            className={`cursor-pointer w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors ${
              isAnalyticsActive
                ? 'bg-white text-black font-medium'
                : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <BarChart3 className="w-3.5 h-3.5 shrink-0" />
              <span>Análises</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onTabChange('system');
              onClose();
            }}
            className={`cursor-pointer w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors ${
              isSystemActive
                ? 'bg-white text-black font-medium'
                : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>Sistema</span>
            </span>
          </button>
        </nav>

        {/* Root Folder Compact Row */}
        <div className="pt-2 border-t border-neutral-900">
          <div className="flex items-center justify-between gap-1 px-1">
            <button
              type="button"
              onClick={() => {
                onOpenFolderPicker();
                onClose();
              }}
              title="Trocar pasta raiz"
              className="cursor-pointer flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors text-left"
            >
              <Folder className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              <span className="truncate font-medium">
                {currentFolder ? currentFolder.name : 'FUNDOS'}
              </span>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {isScanning && onCancelScan && (
                <button
                  type="button"
                  onClick={onCancelScan}
                  title="Cancelar varredura"
                  className="cursor-pointer p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onRefresh}
                disabled={isScanning}
                title="Sincronizar vídeos"
                className="cursor-pointer p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin text-white' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Subfolders */}
        {folders.length > 0 && (
          <div className="pt-2 border-t border-neutral-900">
            <button
              type="button"
              onClick={() => setFoldersExpanded((prev) => !prev)}
              className="cursor-pointer w-full flex items-center justify-between px-2 py-1 text-[10px] font-medium text-neutral-500 hover:text-neutral-300 uppercase tracking-wider transition-colors"
            >
              <span>Subpastas ({folders.length})</span>
              {foldersExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>

            {foldersExpanded && (
              <div className="mt-1.5 space-y-0.5 max-h-60 overflow-y-auto scrollbar-thin pr-1">
                <button
                  type="button"
                  onClick={() => {
                    onSelectFolder('all');
                    onClose();
                  }}
                  className={`cursor-pointer w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                    selectedFolderId === 'all'
                      ? 'bg-neutral-800 text-white font-medium'
                      : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
                  }`}
                >
                  <span className="truncate">Todas</span>
                  <span className="text-[10px] font-mono text-neutral-500 ml-2 shrink-0">
                    {totalVideos}
                  </span>
                </button>

                {folders.map((f) => {
                  const isSelected = selectedFolderId === f.id;
                  return (
                    <button
                      type="button"
                      key={f.id}
                      onClick={() => {
                        onSelectFolder(f.id);
                        onClose();
                      }}
                      className={`cursor-pointer w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                        isSelected
                          ? 'bg-neutral-800 text-white font-medium'
                          : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
                      }`}
                    >
                      <span className="truncate" title={f.path}>
                        {f.name}
                      </span>
                      {f.videoCount !== undefined && (
                        <span className="text-[10px] font-mono text-neutral-500 ml-2 shrink-0">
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

        {/* Top Themes */}
        {topTags.length > 0 && (
          <div className="pt-2 border-t border-neutral-900">
            <button
              type="button"
              onClick={() => setThemesExpanded((prev) => !prev)}
              className="cursor-pointer w-full flex items-center justify-between px-2 py-1 text-[10px] font-medium text-neutral-500 hover:text-neutral-300 uppercase tracking-wider transition-colors"
            >
              <span>Temas</span>
              {themesExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>

            {themesExpanded && (
              <div className="mt-2 flex flex-wrap gap-1.5 px-1">
                {topTags.slice(0, 12).map((t) => {
                  const isTagActive = selectedTag?.toLowerCase() === t.tag.toLowerCase();
                  return (
                    <button
                      type="button"
                      key={t.tag}
                      onClick={() => {
                        onSelectTag(isTagActive ? null : t.tag);
                        onClose();
                      }}
                      className={`cursor-pointer px-2 py-1 rounded-md text-[11px] transition-colors ${
                        isTagActive
                          ? 'bg-white text-black font-medium'
                          : 'bg-neutral-900 border border-neutral-800 text-neutral-400 hover:text-white hover:border-neutral-700'
                      }`}
                    >
                      {t.tag}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact User Footer */}
      {user && (
        <div className="p-3 border-t border-neutral-900 bg-neutral-950 sticky bottom-0 z-10 space-y-2.5">
          {!driveConnected && onConnectDrive && (
            <button
              type="button"
              onClick={() => {
                onConnectDrive();
                onClose();
              }}
              className="cursor-pointer w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white hover:bg-neutral-200 text-black font-medium text-xs transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Conectar Drive</span>
            </button>
          )}

          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5 min-w-0">
              {user.picture ? (
                <img
                  src={user.picture}
                  alt={user.name || 'Usuário'}
                  className="w-6 h-6 rounded-full border border-neutral-800 object-cover shrink-0 grayscale"
                />
              ) : (
                <div className="w-6 h-6 rounded-full bg-neutral-800 text-neutral-200 flex items-center justify-center text-[11px] font-medium shrink-0">
                  {user.name ? user.name[0].toUpperCase() : 'U'}
                </div>
              )}
              <p className="text-xs text-neutral-200 truncate font-medium">
                {user.name || user.email || 'Usuário'}
              </p>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {driveConnected && onDisconnectDrive && (
                <button
                  type="button"
                  onClick={onDisconnectDrive}
                  title="Desconectar Google Drive"
                  className="cursor-pointer p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
                >
                  <Unplug className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onLogout();
                  onClose();
                }}
                title="Sair"
                className="cursor-pointer p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 border-r border-neutral-900 bg-neutral-950">
        {sidebarContent}
      </aside>

      {isOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/80 backdrop-blur-sm"
            onClick={onClose}
          />
          <div className="relative z-10 w-64 max-w-[85vw] h-full bg-neutral-950 border-r border-neutral-900 flex flex-col">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
};
