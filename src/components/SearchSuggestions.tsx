import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Tag, Folder, Film, Monitor, CornerDownLeft } from 'lucide-react';
import { DriveFolder, DriveVideo, ResolutionCategory } from '../types';
import { VideoTag } from '../services/tags';

export interface SearchSuggestionItem {
  id: string;
  type: 'video' | 'tag' | 'folder' | 'resolution';
  title: string;
  subtitle?: string;
  value: string;
  resolutionId?: ResolutionCategory;
  folderId?: string;
}

interface SearchSuggestionsProps {
  value: string;
  onChange: (value: string) => void;
  videos: DriveVideo[];
  folders: DriveFolder[];
  topTags: VideoTag[];
  onSelectResolution?: (res: ResolutionCategory) => void;
  onSelectFolder?: (folderId: string) => void;
  onSelectTag?: (tag: string) => void;
}

export const SearchSuggestions: React.FC<SearchSuggestionsProps> = ({
  value,
  onChange,
  videos,
  folders,
  topTags,
  onSelectResolution,
  onSelectFolder,
  onSelectTag,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Close on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Compute suggestions based on input
  const suggestions: SearchSuggestionItem[] = React.useMemo(() => {
    const query = value.trim().toLowerCase();

    // If query is empty, show top tags and resolutions as quick suggestions
    if (!query || query.length < 1) {
      const quickItems: SearchSuggestionItem[] = [];

      // Add top frequent tags
      for (const t of topTags.slice(0, 5)) {
        quickItems.push({
          id: `tag-quick-${t.tag}`,
          type: 'tag',
          title: t.tag,
          subtitle: `${t.count} vídeos com este nome/tema`,
          value: t.tag,
        });
      }

      // Add popular resolution formats from Pipeline
      quickItems.push(
        {
          id: 'res-quick-1080p',
          type: 'resolution',
          title: '1080P Full HD',
          subtitle: 'Vídeos em resolução 1080P',
          value: '1080P',
          resolutionId: '1080P',
        },
        {
          id: 'res-quick-4k',
          type: 'resolution',
          title: '4K UHD',
          subtitle: 'Vídeos em altíssima definição 4K',
          value: '4K',
          resolutionId: '4K',
        },
        {
          id: 'res-quick-ultrawide',
          type: 'resolution',
          title: 'Ultrawide (21:9)',
          subtitle: 'Formato Ultrawide do Pipeline',
          value: 'Ultrawide',
          resolutionId: 'ULTRAWIDE',
        },
        {
          id: 'res-quick-super-ultrawide',
          type: 'resolution',
          title: 'Super Ultrawide (32:9)',
          subtitle: 'Formato Super Ultrawide do Pipeline',
          value: 'Super Ultrawide',
          resolutionId: 'SUPER_ULTRAWIDE',
        },
        {
          id: 'res-quick-triple-ultrawide',
          type: 'resolution',
          title: 'Triple Ultrawide (48:9)',
          subtitle: 'Formato Triple Ultrawide do Pipeline',
          value: 'Triple Ultrawide',
          resolutionId: 'TRIPLE_ULTRAWIDE',
        }
      );

      return quickItems;
    }

    const items: SearchSuggestionItem[] = [];

    // 1. Tag / Theme matches (highest priority from Pipeline)
    for (const t of topTags) {
      if (t.tag.toLowerCase().includes(query)) {
        items.push({
          id: `tag-${t.tag}`,
          type: 'tag',
          title: t.tag,
          subtitle: `${t.count} vídeos com este nome/projeto`,
          value: t.tag,
        });
      }
    }

    // 2. Resolution matches from Pipeline
    const resolutions: { id: ResolutionCategory; name: string }[] = [
      { id: '1080P', name: '1080P Full HD' },
      { id: '4K', name: '4K UHD' },
      { id: 'ULTRAWIDE', name: 'Ultrawide (21:9)' },
      { id: 'SUPER_ULTRAWIDE', name: 'Super Ultrawide (32:9)' },
      { id: 'TRIPLE_ULTRAWIDE', name: 'Triple Ultrawide (48:9)' },
    ];

    for (const r of resolutions) {
      if (r.name.toLowerCase().includes(query) || r.id.includes(query)) {
        items.push({
          id: `res-${r.id}`,
          type: 'resolution',
          title: r.name,
          subtitle: 'Filtro de formato e proporção',
          value: r.name,
          resolutionId: r.id,
        });
      }
    }

    // 3. Subfolder matches
    for (const f of folders) {
      if (f.name.toLowerCase().includes(query) || f.path.toLowerCase().includes(query)) {
        items.push({
          id: `folder-${f.id}`,
          type: 'folder',
          title: f.name,
          subtitle: f.path,
          value: f.name,
          folderId: f.id,
        });
      }
    }

    // 4. Video title matches (max 4)
    const matchingVideos = videos.filter((v) => v.name.toLowerCase().includes(query)).slice(0, 4);
    for (const v of matchingVideos) {
      items.push({
        id: `vid-${v.id}`,
        type: 'video',
        title: v.name,
        subtitle: `${v.resolutionLabel} • ${v.folderPath}`,
        value: v.name,
      });
    }

    return items.slice(0, 8);
  }, [value, videos, folders, topTags]);

  const handleSelect = (item: SearchSuggestionItem) => {
    if (item.type === 'resolution' && item.resolutionId && onSelectResolution) {
      onSelectResolution(item.resolutionId);
      onChange('');
    } else if (item.type === 'folder' && item.folderId && onSelectFolder) {
      onSelectFolder(item.folderId);
      onChange('');
    } else if (item.type === 'tag' && onSelectTag) {
      onSelectTag(item.value);
      onChange(item.value);
    } else {
      onChange(item.value);
    }
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === 'Enter') {
      if (selectedIndex >= 0 && selectedIndex < suggestions.length) {
        e.preventDefault();
        handleSelect(suggestions[selectedIndex]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const getIcon = (type: SearchSuggestionItem['type']) => {
    switch (type) {
      case 'resolution':
        return <Monitor className="w-3.5 h-3.5 text-indigo-400" />;
      case 'tag':
        return <Tag className="w-3.5 h-3.5 text-blue-400" />;
      case 'folder':
        return <Folder className="w-3.5 h-3.5 text-amber-400" />;
      case 'video':
      default:
        return <Film className="w-3.5 h-3.5 text-zinc-400" />;
    }
  };

  return (
    <div ref={containerRef} className="relative flex-1 max-w-xl">
      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 pointer-events-none" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setIsOpen(true);
          setSelectedIndex(-1);
        }}
        onFocus={() => {
          setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
        placeholder="Buscar por nome do arquivo, tema, resolução ou pasta..."
        className="w-full pl-10 pr-9 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-100 placeholder-zinc-500 text-xs md:text-sm focus:outline-none focus:border-blue-500/70 focus:ring-1 focus:ring-blue-500/50 transition-all"
      />

      {value && (
        <button
          onClick={() => {
            onChange('');
            setIsOpen(false);
          }}
          className="cursor-pointer absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-zinc-400 hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Autocomplete Suggestions Dropdown */}
      {isOpen && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-zinc-900/95 border border-zinc-800 rounded-2xl shadow-2xl backdrop-blur-xl overflow-hidden animate-in fade-in slide-in-from-top-1 duration-150">
          <div className="p-1.5 space-y-0.5 max-h-72 overflow-y-auto">
            {suggestions.map((item, idx) => {
              const isSelected = selectedIndex === idx;
              return (
                <button
                  key={item.id}
                  onClick={() => handleSelect(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`cursor-pointer w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors ${
                    isSelected ? 'bg-blue-600/20 text-blue-200' : 'text-zinc-300 hover:bg-zinc-800/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-1 rounded-lg bg-zinc-800/80 shrink-0">
                      {getIcon(item.type)}
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium truncate text-zinc-100">{item.title}</p>
                      {item.subtitle && (
                        <p className="text-[10px] text-zinc-500 truncate">{item.subtitle}</p>
                      )}
                    </div>
                  </div>

                  <span className="text-[10px] text-zinc-500 flex items-center gap-1 shrink-0 ml-2">
                    <CornerDownLeft className="w-3 h-3 text-zinc-600" />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="px-3 py-1.5 bg-zinc-950/60 border-t border-zinc-800/80 text-[10px] text-zinc-500 flex items-center justify-between">
            <span>Use ↑ ↓ para navegar e Enter para escolher</span>
            <span className="font-mono">{suggestions.length} sugestões</span>
          </div>
        </div>
      )}
    </div>
  );
};
