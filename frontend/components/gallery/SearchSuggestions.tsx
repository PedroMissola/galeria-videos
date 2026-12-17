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
        return <Monitor className="w-3.5 h-3.5 text-neutral-400" />;
      case 'tag':
        return <Tag className="w-3.5 h-3.5 text-neutral-400" />;
      case 'folder':
        return <Folder className="w-3.5 h-3.5 text-neutral-400" />;
      case 'video':
      default:
        return <Film className="w-3.5 h-3.5 text-neutral-400" />;
    }
  };

  return (
    <div ref={containerRef} className="relative flex-1">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500 pointer-events-none" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setIsOpen(true);
          setSelectedIndex(-1);
        }}
        onFocus={() => setIsOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder="Buscar vídeos..."
        role="combobox"
        aria-expanded={isOpen && suggestions.length > 0}
        aria-controls="search-suggestions-listbox"
        aria-autocomplete="list"
        aria-activedescendant={
          isOpen && selectedIndex >= 0 && selectedIndex < suggestions.length
            ? `search-suggestion-${selectedIndex}`
            : undefined
        }
        aria-label="Buscar vídeos"
        className="w-full pl-9 pr-8 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 placeholder-neutral-500 text-xs md:text-sm focus:outline-none focus:border-neutral-500 transition-colors"
      />

      {value && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            setIsOpen(false);
          }}
          aria-label="Limpar busca"
          className="cursor-pointer absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-neutral-500 hover:text-white transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {isOpen && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-neutral-950 border border-neutral-800 rounded-xl shadow-2xl overflow-hidden">
          <div
            id="search-suggestions-listbox"
            role="listbox"
            aria-label="Sugestões de busca"
            className="p-1.5 space-y-0.5 max-h-72 overflow-y-auto scrollbar-thin"
          >
            {suggestions.map((item, idx) => {
              const isSelected = selectedIndex === idx;
              return (
                <button
                  type="button"
                  key={item.id}
                  id={`search-suggestion-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelect(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`cursor-pointer w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                    isSelected
                      ? 'bg-neutral-800 text-white'
                      : 'text-neutral-300 hover:bg-neutral-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-1 rounded bg-neutral-900 border border-neutral-800 shrink-0">
                      {getIcon(item.type)}
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium truncate text-neutral-100">{item.title}</p>
                      {item.subtitle && (
                        <p className="text-[10px] text-neutral-500 truncate">{item.subtitle}</p>
                      )}
                    </div>
                  </div>

                  <CornerDownLeft className="w-3 h-3 text-neutral-600 shrink-0 ml-2" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
