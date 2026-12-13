import React, { useState } from 'react';
import { X, Folder, Search, Check, FolderTree, AlertCircle } from 'lucide-react';
import { DriveFolder } from '../../types';

interface FolderSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  detectedFolders: DriveFolder[];
  currentFolder: DriveFolder | null;
  onSelectFolder: (folder: DriveFolder) => void;
  onCustomSearch: (folderName: string) => Promise<void>;
}

export const FolderSelectorModal: React.FC<FolderSelectorModalProps> = ({
  isOpen,
  onClose,
  detectedFolders,
  currentFolder,
  onSelectFolder,
  onCustomSearch,
}) => {
  const [customInput, setCustomInput] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchFeedback, setSearchFeedback] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customInput.trim()) return;
    setIsSearching(true);
    setSearchFeedback(null);
    try {
      await onCustomSearch(customInput.trim());
    } catch (err: unknown) {
      setSearchFeedback((err as Error).message || 'Erro ao buscar pastas');
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="absolute inset-0" onClick={onClose} />

      <div
        className="relative z-10 w-full max-w-lg bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center">
              <FolderTree className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Selecionar Pasta Raiz</h3>
              <p className="text-xs text-zinc-400">Escolha a pasta de vídeos a ser escaneada</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="cursor-pointer p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 max-h-[60vh] overflow-y-auto">
          {/* Custom Search Form */}
          <form onSubmit={handleSearchSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="Buscar por outro nome de pasta..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-blue-500/80"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !customInput.trim()}
              className="cursor-pointer px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium transition-colors"
            >
              {isSearching ? 'Buscando...' : 'Buscar'}
            </button>
          </form>

          {searchFeedback && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-red-950/50 border border-red-800/80 text-red-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{searchFeedback}</span>
            </div>
          )}

          {/* List of detected folders */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
              Pastas Encontradas
            </p>

            {detectedFolders.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500 bg-zinc-900/40 rounded-xl border border-zinc-800/60">
                Nenhuma pasta chamada &quot;FUNDOS&quot; encontrada automaticamente. Use a busca acima para pesquisar pelo nome exato no seu Drive.
              </div>
            ) : (
              detectedFolders.map((folder) => {
                const isSelected = currentFolder?.id === folder.id;
                return (
                  <button
                    key={folder.id}
                    onClick={() => {
                      onSelectFolder(folder);
                      onClose();
                    }}
                    className={`cursor-pointer w-full text-left p-3 rounded-xl border transition-all flex items-center justify-between ${
                      isSelected
                        ? 'bg-blue-600/10 border-blue-500/40 text-blue-200'
                        : 'bg-zinc-900/60 border-zinc-800 hover:border-zinc-700 text-zinc-200 hover:bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Folder className={`w-4 h-4 shrink-0 ${isSelected ? 'text-blue-400' : 'text-zinc-400'}`} />
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">{folder.name}</p>
                        <p className="text-[10px] text-zinc-500 font-mono truncate">{folder.id}</p>
                      </div>
                    </div>

                    {isSelected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
