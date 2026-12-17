import React, { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-selector-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
    >
      <div className="absolute inset-0" onClick={onClose} />

      <div
        className="relative z-10 w-full max-w-md bg-neutral-950 border border-neutral-800 rounded-xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <FolderTree className="w-4 h-4 text-neutral-300" />
            <h3 id="folder-selector-title" className="text-sm font-medium text-white">Selecionar Pasta Raiz</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="cursor-pointer p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4 max-h-[60vh] overflow-y-auto scrollbar-thin">
          <form onSubmit={handleSearchSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500" />
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="Nome da pasta..."
                aria-label="Nome da pasta"
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-black border border-neutral-800 text-xs text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !customInput.trim()}
              className="cursor-pointer px-3.5 py-2 rounded-lg bg-white hover:bg-neutral-200 disabled:opacity-40 text-black text-xs font-medium transition-colors"
            >
              {isSearching ? 'Buscando...' : 'Buscar'}
            </button>
          </form>

          {searchFeedback && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-neutral-900 border border-neutral-700 text-neutral-200 text-xs">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
              <span>{searchFeedback}</span>
            </div>
          )}

          <div className="space-y-1.5">
            {detectedFolders.length === 0 ? (
              <div className="p-6 text-center text-xs text-neutral-500 bg-black rounded-lg border border-neutral-900">
                Nenhuma pasta encontrada. Use a busca acima.
              </div>
            ) : (
              detectedFolders.map((folder) => {
                const isSelected = currentFolder?.id === folder.id;
                return (
                  <button
                    type="button"
                    key={folder.id}
                    onClick={() => {
                      onSelectFolder(folder);
                      onClose();
                    }}
                    className={`cursor-pointer w-full text-left px-3 py-2.5 rounded-lg border transition-colors flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-neutral-900 border-white/40 text-white'
                        : 'bg-black border-neutral-900 hover:border-neutral-700 text-neutral-300 hover:bg-neutral-900/60'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Folder className={`w-4 h-4 shrink-0 ${isSelected ? 'text-white' : 'text-neutral-500'}`} />
                      <span className="text-xs font-medium truncate">{folder.name}</span>
                    </div>

                    {isSelected && <Check className="w-4 h-4 text-white shrink-0" />}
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
