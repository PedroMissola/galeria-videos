import React from 'react';
import {
  SlidersHorizontal,
  Folder,
  LayoutGrid,
  Grid3X3,
  Grid2X2,
  Star,
  Tag,
  Flame,
  Layers,
  X,
} from 'lucide-react';
import { DriveFolder, DriveVideo, ResolutionCategory, SortOption } from '../types';
import { VideoTag } from '../services/tags';
import { SearchSuggestions } from './SearchSuggestions';

export type GroupByOption = 'none' | 'theme' | 'folder' | 'resolution';

interface FilterBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  selectedResolution: ResolutionCategory;
  onSelectResolution: (res: ResolutionCategory) => void;
  folders: DriveFolder[];
  selectedFolderId: string;
  onSelectFolder: (folderId: string) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  resolutionCounts: Record<ResolutionCategory, number>;
  gridDensity: 'compact' | 'normal' | 'large';
  onGridDensityChange: (density: 'compact' | 'normal' | 'large') => void;
  showOnlyFavorites: boolean;
  onToggleFavorites: () => void;
  favoritesCount: number;
  topTags: VideoTag[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  groupBy: GroupByOption;
  onGroupByChange: (groupBy: GroupByOption) => void;
  videos: DriveVideo[];
}

export const FilterBar: React.FC<FilterBarProps> = ({
  searchQuery,
  onSearchChange,
  selectedResolution,
  onSelectResolution,
  folders,
  selectedFolderId,
  onSelectFolder,
  sortBy,
  onSortChange,
  resolutionCounts,
  gridDensity,
  onGridDensityChange,
  showOnlyFavorites,
  onToggleFavorites,
  favoritesCount,
  topTags,
  selectedTag,
  onSelectTag,
  groupBy,
  onGroupByChange,
  videos,
}) => {
  const resolutions: { id: ResolutionCategory; label: string; badge?: string }[] = [
    { id: 'all', label: 'Todos os formatos' },
    { id: '1080P', label: '1080P Full HD (16:9)', badge: '16:9' },
    { id: '9:16', label: 'Vertical (9:16)', badge: '9:16' },
    { id: '1:1', label: 'Quadrado (1:1)', badge: '1:1' },
    { id: '4:3', label: 'Standard (4:3)', badge: '4:3' },
    { id: '4K', label: '4K UHD', badge: '4K' },
    { id: 'ULTRAWIDE', label: 'Ultrawide (21:9)', badge: '21:9' },
    { id: 'SUPER_ULTRAWIDE', label: 'Super Ultrawide (32:9)', badge: '32:9' },
    { id: 'TRIPLE_ULTRAWIDE', label: 'Triple Ultrawide (48:9)', badge: '48:9' },
  ];

  return (
    <div className="bg-zinc-950/60 border-b border-zinc-800/80 px-4 md:px-8 py-3.5 space-y-3.5">
      {/* Top Search with Autocomplete & Primary Controls */}
      <div className="max-w-7xl mx-auto flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        {/* Search Input with Interactive Autocomplete Suggestions */}
        <SearchSuggestions
          value={searchQuery}
          onChange={onSearchChange}
          videos={videos}
          folders={folders}
          topTags={topTags}
          onSelectResolution={onSelectResolution}
          onSelectFolder={onSelectFolder}
          onSelectTag={onSelectTag}
        />

        {/* Action Selectors: Group By, Subfolders, Sort, Grid Layout */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Grouping Selector */}
          <div className="relative flex items-center">
            <Layers className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-blue-400 pointer-events-none" />
            <select
              value={groupBy}
              onChange={(e) => onGroupByChange(e.target.value as GroupByOption)}
              className="cursor-pointer appearance-none pl-8 pr-7 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs font-medium focus:outline-none focus:border-blue-500/70 transition-all"
            >
              <option value="none">Sem agrupamento</option>
              <option value="theme">Agrupar por Nomes / Temas</option>
              <option value="folder">Agrupar por Subpasta</option>
              <option value="resolution">Agrupar por Resolução</option>
            </select>
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500 text-[10px]">
              ▼
            </div>
          </div>

          {/* Subfolder Filter */}
          <div className="relative flex items-center">
            <Folder className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400 pointer-events-none" />
            <select
              value={selectedFolderId}
              onChange={(e) => onSelectFolder(e.target.value)}
              className="cursor-pointer appearance-none pl-8 pr-7 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs font-medium focus:outline-none focus:border-blue-500/70 transition-all max-w-[170px] truncate"
            >
              <option value="all">Todas as subpastas ({folders.length})</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.path} {folder.videoCount !== undefined ? `(${folder.videoCount})` : ''}
                </option>
              ))}
            </select>
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500 text-[10px]">
              ▼
            </div>
          </div>

          {/* Sort Selector */}
          <div className="relative flex items-center">
            <SlidersHorizontal className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400 pointer-events-none" />
            <select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortOption)}
              className="cursor-pointer appearance-none pl-8 pr-7 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs font-medium focus:outline-none focus:border-blue-500/70 transition-all"
            >
              <optgroup label="Data de Upload">
                <option value="upload-newest">Data: Mais recente</option>
                <option value="upload-oldest">Data: Mais antigo</option>
              </optgroup>
              <optgroup label="Nome do Arquivo">
                <option value="name-asc">Nome: A até Z</option>
                <option value="name-desc">Nome: Z até A</option>
              </optgroup>
              <optgroup label="Resolução">
                <option value="resolution-desc">Resolução: Maior (4K / 21:9)</option>
                <option value="resolution-asc">Resolução: Menor</option>
              </optgroup>
              <optgroup label="Outros">
                <option value="size-desc">Tamanho do arquivo</option>
                <option value="duration-desc">Duração</option>
              </optgroup>
            </select>
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500 text-[10px]">
              ▼
            </div>
          </div>

          {/* Grid Layout Density */}
          <div className="hidden sm:flex items-center p-1 bg-zinc-900 border border-zinc-800 rounded-xl">
            <button
              onClick={() => onGridDensityChange('compact')}
              title="Grade compacta"
              className={`cursor-pointer p-1.5 rounded-lg transition-colors ${
                gridDensity === 'compact'
                  ? 'bg-zinc-800 text-white shadow-sm'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onGridDensityChange('normal')}
              title="Grade padrão"
              className={`cursor-pointer p-1.5 rounded-lg transition-colors ${
                gridDensity === 'normal'
                  ? 'bg-zinc-800 text-white shadow-sm'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onGridDensityChange('large')}
              title="Grade expandida"
              className={`cursor-pointer p-1.5 rounded-lg transition-colors ${
                gridDensity === 'large'
                  ? 'bg-zinc-800 text-white shadow-sm'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Grid2X2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Resolution & Favorites Row */}
      <div className="max-w-7xl mx-auto flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
        {/* Favorites Filter Tab */}
        <button
          onClick={onToggleFavorites}
          className={`cursor-pointer shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
            showOnlyFavorites
              ? 'bg-amber-500 text-zinc-950 font-semibold shadow-md shadow-amber-500/20'
              : 'bg-zinc-900/90 text-zinc-300 hover:text-white hover:bg-zinc-850 border border-zinc-800/80'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${showOnlyFavorites ? 'fill-current' : 'text-amber-400'}`} />
          <span>Favoritos</span>
          <span
            className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
              showOnlyFavorites
                ? 'bg-amber-600 text-amber-950'
                : 'bg-zinc-800 text-zinc-400'
            }`}
          >
            {favoritesCount}
          </span>
        </button>

        <span className="w-px h-5 bg-zinc-800 shrink-0 mx-1" />

        {/* Resolution Tabs */}
        {resolutions.map((item) => {
          const isActive = !showOnlyFavorites && selectedResolution === item.id;
          const count = resolutionCounts[item.id] ?? 0;

          return (
            <button
              key={item.id}
              onClick={() => {
                if (showOnlyFavorites) onToggleFavorites();
                onSelectResolution(item.id);
              }}
              className={`cursor-pointer shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
                isActive
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                  : 'bg-zinc-900/90 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-850 border border-zinc-800/80'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                  isActive
                    ? 'bg-blue-700/60 text-blue-100'
                    : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Dynamic Name Themes / Top Tags Row */}
      {topTags.length > 0 && (
        <div className="max-w-7xl mx-auto flex items-center gap-2 overflow-x-auto pt-1 pb-0.5 scrollbar-none border-t border-zinc-900">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 shrink-0 font-medium mr-1">
            <Flame className="w-3.5 h-3.5 text-blue-400" />
            <span>Nomes Mais Recorrentes:</span>
          </div>

          {selectedTag && (
            <button
              onClick={() => onSelectTag(null)}
              className="cursor-pointer shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 text-zinc-200 text-[11px] font-medium border border-zinc-700 hover:bg-zinc-750"
            >
              <span>Limpar filtro</span>
              <X className="w-3 h-3 text-zinc-400" />
            </button>
          )}

          {topTags.map((t) => {
            const isTagActive = selectedTag?.toLowerCase() === t.tag.toLowerCase();
            return (
              <button
                key={t.tag}
                onClick={() => onSelectTag(isTagActive ? null : t.tag)}
                className={`cursor-pointer shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] transition-all ${
                  isTagActive
                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/50 font-medium'
                    : 'bg-zinc-900/70 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-850 border border-zinc-800/60'
                }`}
              >
                <Tag className="w-2.5 h-2.5 text-zinc-500" />
                <span>{t.tag}</span>
                <span className="text-[10px] text-zinc-400 font-mono">({t.count})</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
