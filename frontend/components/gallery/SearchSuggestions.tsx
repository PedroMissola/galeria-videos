import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Tag, Folder, Film, Monitor, CornerDownLeft } from 'lucide-react';
import { api, type AutocompleteSuggestion } from '../../services/api';
import type { ResolutionCategory } from '../../types';

interface SearchSuggestionsProps {
  value: string;
  onChange: (value: string) => void;
  onSelectResolution?: (res: ResolutionCategory) => void;
  onSelectFolder?: (folderId: string) => void;
  onSelectTag?: (tag: string) => void;
}

export const SearchSuggestions: React.FC<SearchSuggestionsProps> = ({
  value,
  onChange,
  onSelectResolution,
  onSelectFolder,
  onSelectTag,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [suggestions, setSuggestions] = useState<AutocompleteSuggestion[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .autocompleteVideos(value, controller.signal)
        .then((items) => {
          if (!controller.signal.aborted) {
            setSuggestions(items);
          }
        })
        .catch(() => {});
    }, value ? 180 : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, isOpen]);

  const handleSelect = (item: AutocompleteSuggestion) => {
    if (item.type === 'format' && item.formatKey && onSelectResolution) {
      onSelectResolution(item.formatKey as ResolutionCategory);
      onChange('');
    } else if (item.type === 'folder' && item.folderId && onSelectFolder) {
      onSelectFolder(item.folderId);
      onChange('');
    } else if (item.type === 'tag' && onSelectTag) {
      // Activate only the tag filter and clear text search to avoid hidden dual-filtering
      onSelectTag(item.value);
      onChange('');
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

  const getIcon = (type: AutocompleteSuggestion['type']) => {
    switch (type) {
      case 'format':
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
