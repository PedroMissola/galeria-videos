import React from 'react';
import { AppUser } from '../services/auth';
import { Film, RefreshCw, FolderSearch, LogOut, HardDrive, Video, Database, KeyRound, Radio, LayoutGrid } from 'lucide-react';
import { DriveFolder } from '../types';

interface HeaderProps {
  user: AppUser | null;
  currentFolder: DriveFolder | null;
  totalVideos: number;
  filteredCount: number;
  totalSizeFormatted: string;
  isScanning: boolean;
  onRefresh: () => void;
  onOpenFolderPicker: () => void;
  onLogout: () => void;
  lastSyncFormatted?: string | null;
  hasLiveToken: boolean;
  onConnectToken?: () => void;
  activeTab?: 'gallery' | 'ndi-studio';
  onTabChange?: (tab: 'gallery' | 'ndi-studio') => void;
  ndiPlaylistCount?: number;
}

export const Header: React.FC<HeaderProps> = ({
  user,
  currentFolder,
  totalVideos,
  filteredCount,
  totalSizeFormatted,
  isScanning,
  onRefresh,
  onOpenFolderPicker,
  onLogout,
  lastSyncFormatted,
  hasLiveToken,
  onConnectToken,
  activeTab = 'gallery',
  onTabChange,
  ndiPlaylistCount = 0,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-zinc-950/80 backdrop-blur-md border-b border-zinc-800/80 px-4 md:px-8 py-3.5 transition-all">
      <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
        {/* Brand & Navigation Tabs */}
        <div className="flex items-center gap-4 w-full md:w-auto justify-between md:justify-start">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20">
              <Film className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-zinc-100 tracking-tight text-sm">GALERIA</span>
                <span className="text-xs px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-400 font-mono font-medium border border-blue-500/20">
                  {currentFolder ? currentFolder.name : 'FUNDOS'}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                {currentFolder ? currentFolder.path : 'Google Drive'}
              </p>
            </div>
          </div>

          {/* Navigation View Switcher (Galeria vs Playout NDI) */}
          {onTabChange && (
            <div className="flex items-center bg-zinc-900/90 border border-zinc-800 p-1 rounded-xl">
              <button
                onClick={() => onTabChange('gallery')}
                className={`cursor-pointer px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all ${
                  activeTab === 'gallery'
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Galeria</span>
              </button>

              <button
                onClick={() => onTabChange('ndi-studio')}
                className={`cursor-pointer px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all ${
                  activeTab === 'ndi-studio'
                    ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Radio className={`w-3.5 h-3.5 ${ndiPlaylistCount > 0 ? 'text-emerald-400 animate-pulse' : ''}`} />
                <span>Estúdio OBS</span>
                {ndiPlaylistCount > 0 && (
                  <span
                    className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                      activeTab === 'ndi-studio'
                        ? 'bg-white/20 text-white'
                        : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    }`}
                  >
                    {ndiPlaylistCount}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Mobile folder actions */}
          <div className="flex md:hidden items-center gap-2">
            <button
              onClick={onRefresh}
              disabled={isScanning}
              title="Recarregar vídeos"
              className="cursor-pointer p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white"
            >
              <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin text-blue-400' : ''}`} />
            </button>
            <button
              onClick={onOpenFolderPicker}
              title="Trocar pasta"
              className="cursor-pointer p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white"
            >
              <FolderSearch className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Stats & Cache counter */}
        <div className="hidden lg:flex items-center gap-4 text-xs text-zinc-400 px-4 py-1.5 rounded-full bg-zinc-900/60 border border-zinc-800">
          <div className="flex items-center gap-1.5">
            <Video className="w-3.5 h-3.5 text-blue-400" />
            <span>
              <strong className="text-zinc-200">{filteredCount}</strong> de {totalVideos} vídeos
            </span>
          </div>
          <span className="w-1 h-1 rounded-full bg-zinc-700" />
          <div className="flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
            <span>{totalSizeFormatted} total</span>
          </div>
          {lastSyncFormatted && (
            <>
              <span className="w-1 h-1 rounded-full bg-zinc-700" />
              <div className="flex items-center gap-1.5 text-emerald-400/90" title="Vídeos salvos no cache local">
                <Database className="w-3.5 h-3.5 text-emerald-400" />
                <span>{lastSyncFormatted}</span>
              </div>
            </>
          )}
        </div>

        {/* Action Controls & User menu */}
        <div className="flex items-center gap-2.5 w-full md:w-auto justify-end">
          {/* Reconnect token button if in cache-only mode */}
          {!hasLiveToken && onConnectToken && (
            <button
              onClick={onConnectToken}
              title="Conectar com o Google Drive para downloads diretos e sincronização em tempo real"
              className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-medium transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Conectar API</span>
            </button>
          )}

          {/* Desktop Refresh button */}
          <button
            onClick={onRefresh}
            disabled={isScanning}
            className="cursor-pointer hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 hover:text-white transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin text-blue-400' : ''}`} />
            <span>{isScanning ? 'Sincronizando...' : 'Atualizar'}</span>
          </button>

          {/* Desktop Folder Switcher */}
          <button
            onClick={onOpenFolderPicker}
            className="cursor-pointer hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 hover:text-white transition-colors"
          >
            <FolderSearch className="w-3.5 h-3.5 text-zinc-400" />
            <span>Pastas</span>
          </button>

          {/* User profile */}
          {user && (
            <div className="flex items-center gap-2.5 pl-2 border-l border-zinc-800">
              {user.picture ? (
                <img
                  src={user.picture}
                  alt={user.name || 'Usuário'}
                  className="w-7 h-7 rounded-full ring-1 ring-zinc-700 object-cover"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-blue-600/30 text-blue-300 flex items-center justify-center text-xs font-semibold">
                  {user.name ? user.name[0].toUpperCase() : 'U'}
                </div>
              )}
              <div className="hidden sm:block text-left">
                <p className="text-xs font-medium text-zinc-200 leading-none truncate max-w-[120px]">
                  {user.name || 'Google Drive'}
                </p>
                <p className="text-[10px] text-zinc-500 leading-tight truncate max-w-[120px]">
                  {user.email}
                </p>
              </div>

              <button
                onClick={onLogout}
                title="Sair da conta"
                className="cursor-pointer p-1.5 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-zinc-900 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
