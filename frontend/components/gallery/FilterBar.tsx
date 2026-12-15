import React from 'react';
import {
  SlidersHorizontal,
  LayoutGrid,
  Grid3X3,
  Grid2X2,
  Layers,
  X,
  ChevronDown,
  Menu,
} from 'lucide-react';
import type { ResolutionCategory, SortOption } from '../../types';
import { SearchSuggestions } from './SearchSuggestions';

export type GroupByOption = 'none' | 'theme' | 'folder' | 'resolution';

interface FilterBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  selectedResolution: ResolutionCategory;
  onSelectResolution: (res: ResolutionCategory) => void;
  onSelectFolder: (folderId: string) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  resolutionCounts: Record<string, number>;
  gridDensity: 'compact' | 'normal' | 'large';
  onGridDensityChange: (density: 'compact' | 'normal' | 'large') => void;
  showOnlyFavorites: boolean;
  onToggleFavorites: () => void;
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  selectedFolderId: string;
  selectedFolderName?: string;
  onResetFilters: () => void;
  groupBy: GroupByOption;
  onGroupByChange: (groupBy: GroupByOption) => void;
  onOpenMobileMenu?: () => void;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  searchQuery,
  onSearchChange,
  selectedResolution,
  onSelectResolution,
  onSelectFolder,
  sortBy,
  onSortChange,
  resolutionCounts,
  gridDensity,
  onGridDensityChange,
  showOnlyFavorites,
  onToggleFavorites,
  selectedTag,
  onSelectTag,
  selectedFolderId,
  selectedFolderName,
  onResetFilters,
  groupBy,
  onGroupByChange,
  onOpenMobileMenu,
}) => {
  const resolutions: { id: ResolutionCategory; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: '1080P', label: '1080p' },
    { id: '4K', label: '4K' },
    { id: 'ULTRAWIDE', label: '21:9' },
    { id: 'SUPER_ULTRAWIDE', label: '32:9' },
    { id: 'TRIPLE_ULTRAWIDE', label: '48:9' },
    { id: '9:16', label: '9:16' },
    { id: '1:1', label: '1:1' },
    { id: '4:3', label: '4:3' },
  ];

  const visibleResolutions = resolutions.filter(
    (item) =>
      item.id === 'all' ||
      item.id === selectedResolution ||
      (resolutionCounts[item.id] ?? 0) > 0,
  );

  const hasSecondaryChips =
    showOnlyFavorites || Boolean(selectedTag) || selectedFolderId !== 'all';

  return (
    <div className="sticky top-0 z-20 bg-black/90 backdrop-blur-md border-b border-neutral-900 px-4 sm:px-6 lg:px-8 py-3 space-y-2.5">
      {/* Search & Primary Controls */}
      <div className="max-w-[1600px] mx-auto flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
        <div className="flex items-center gap-2 flex-1">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="Abrir menu"
              className="cursor-pointer lg:hidden p-2 rounded-lg bg-neutral-950 hover:bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white transition-colors shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}

          <SearchSuggestions
            value={searchQuery}
            onChange={onSearchChange}
            onSelectResolution={onSelectResolution}
            onSelectFolder={onSelectFolder}
            onSelectTag={(t) => onSelectTag(t)}
          />
        </div>

        {/* Grouping, Sort & Grid Density */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Layers className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500 pointer-events-none" />
            <select
              value={groupBy}
              onChange={(e) => onGroupByChange(e.target.value as GroupByOption)}
              className="cursor-pointer appearance-none pl-8 pr-7 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200 text-xs font-medium focus:outline-none focus:border-neutral-600 transition-colors"
            >
              <option value="none">Sem agrupamento</option>
              <option value="theme">Tema</option>
              <option value="folder">Subpasta</option>
              <option value="resolution">Resolução</option>
            </select>
            <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500 pointer-events-none" />
          </div>

          <div className="relative flex items-center">
            <SlidersHorizontal className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500 pointer-events-none" />
            <select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortOption)}
              className="cursor-pointer appearance-none pl-8 pr-7 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200 text-xs font-medium focus:outline-none focus:border-neutral-600 transition-colors"
            >
              <option value="upload-newest">Mais recente</option>
              <option value="upload-oldest">Mais antigo</option>
              <option value="name-asc">Nome A–Z</option>
              <option value="name-desc">Nome Z–A</option>
              <option value="resolution-desc">Maior resolução</option>
              <option value="resolution-asc">Menor resolução</option>
              <option value="size-desc">Tamanho</option>
              <option value="duration-desc">Duração</option>
            </select>
            <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500 pointer-events-none" />
          </div>

          <div className="hidden sm:flex items-center p-0.5 bg-neutral-950 border border-neutral-800 rounded-lg">
            <button
              type="button"
              onClick={() => onGridDensityChange('compact')}
              title="Grade compacta"
              className={`cursor-pointer p-1.5 rounded-md transition-colors ${
                gridDensity === 'compact'
                  ? 'bg-neutral-800 text-white'
                  : 'text-neutral-500 hover:text-neutral-200'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onGridDensityChange('normal')}
              title="Grade padrão"
              className={`cursor-pointer p-1.5 rounded-md transition-colors ${
                gridDensity === 'normal'
                  ? 'bg-neutral-800 text-white'
                  : 'text-neutral-500 hover:text-neutral-200'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onGridDensityChange('large')}
              title="Grade expandida"
              className={`cursor-pointer p-1.5 rounded-md transition-colors ${
                gridDensity === 'large'
                  ? 'bg-neutral-800 text-white'
                  : 'text-neutral-500 hover:text-neutral-200'
              }`}
            >
              <Grid2X2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Format Filters */}
      <div className="max-w-[1600px] mx-auto flex items-center gap-1.5 overflow-x-auto scrollbar-none">
        {visibleResolutions.map((item) => {
          const isActive = selectedResolution === item.id;
          const count = resolutionCounts[item.id] ?? 0;

          return (
            <button
              type="button"
              key={item.id}
              onClick={() => onSelectResolution(item.id)}
              className={`cursor-pointer shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition-colors ${
                isActive
                  ? 'bg-white text-black font-medium'
                  : 'bg-neutral-950 border border-neutral-800/80 text-neutral-400 hover:text-white hover:border-neutral-700'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`text-[10px] font-mono ${
                  isActive ? 'text-neutral-600' : 'text-neutral-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Secondary Active Chips */}
      {hasSecondaryChips && (
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center gap-1.5 text-xs">
          {showOnlyFavorites && (
            <button
              type="button"
              onClick={onToggleFavorites}
              className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-900 border border-neutral-700 text-neutral-200 hover:text-white"
            >
              <span>Favoritos</span>
              <X className="w-3 h-3 text-neutral-400" />
            </button>
          )}
          {selectedTag && (
            <button
              type="button"
              onClick={() => onSelectTag(null)}
              className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-900 border border-neutral-700 text-neutral-200 hover:text-white"
            >
              <span>Tema: {selectedTag}</span>
              <X className="w-3 h-3 text-neutral-400" />
            </button>
          )}
          {selectedFolderId !== 'all' && (
            <button
              type="button"
              onClick={() => onSelectFolder('all')}
              className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-900 border border-neutral-700 text-neutral-200 hover:text-white"
            >
              <span>Pasta: {selectedFolderName || selectedFolderId}</span>
              <X className="w-3 h-3 text-neutral-400" />
            </button>
          )}
          <button
            type="button"
            onClick={onResetFilters}
            className="cursor-pointer px-2 py-1 text-[11px] text-neutral-500 hover:text-white transition-colors"
          >
            Limpar
          </button>
        </div>
      )}
    </div>
  );
};
