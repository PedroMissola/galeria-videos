import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type CatalogQueryResponse } from '../services/api';
import type { ResolutionCategory, SortOption } from '../types';
import type { GroupByOption } from '../components/gallery/FilterBar';

export type AppTab = 'gallery' | 'ndi-studio' | 'analytics' | 'system';

export interface CatalogFilterState {
  q: string;
  format: ResolutionCategory;
  folderId: string;
  tag: string | null;
  category: string;
  color: string;
  language: string;
  favorites: boolean;
  sort: SortOption;
  groupBy: GroupByOption;
  page: number;
  limit: number;
  tab: AppTab;
}

function readStateFromUrl(): CatalogFilterState {
  if (typeof window === 'undefined') {
    return {
      q: '',
      format: 'all',
      folderId: 'all',
      tag: null,
      category: 'all',
      color: 'all',
      language: 'all',
      favorites: false,
      sort: 'upload-newest',
      groupBy: 'none',
      page: 1,
      limit: 20,
      tab: 'gallery',
    };
  }

  const sp = new URLSearchParams(window.location.search);
  const rawGroup = sp.get('group') || 'none';
  const groupBy: GroupByOption = ['none', 'theme', 'folder', 'resolution'].includes(rawGroup)
    ? (rawGroup as GroupByOption)
    : 'none';

  const urlTab = sp.get('tab') || 'gallery';
  const rawTab: AppTab = (['gallery', 'ndi-studio', 'analytics', 'system'].includes(urlTab)
    ? urlTab
    : 'gallery') as AppTab;
  const page = Math.max(1, Number(sp.get('page') || 1) || 1);
  const limit = Math.min(100, Math.max(4, Number(sp.get('limit') || 20) || 20));

  return {
    q: sp.get('q') || '',
    format: (sp.get('format') || 'all') as ResolutionCategory,
    folderId: sp.get('folder') || 'all',
    tag: sp.get('tag') || null,
    category: sp.get('cat') || 'all',
    color: sp.get('color') || 'all',
    language: sp.get('lang') || 'all',
    favorites: sp.get('fav') === '1' || sp.get('fav') === 'true',
    sort: (sp.get('sort') || 'upload-newest') as SortOption,
    groupBy,
    page,
    limit,
    tab: rawTab,
  };
}

function writeStateToUrl(state: CatalogFilterState) {
  if (typeof window === 'undefined') return;
  const sp = new URLSearchParams();
  if (state.q.trim()) sp.set('q', state.q.trim());
  if (state.format !== 'all') sp.set('format', state.format);
  if (state.folderId !== 'all') sp.set('folder', state.folderId);
  if (state.tag) sp.set('tag', state.tag);
  if (state.category !== 'all') sp.set('cat', state.category);
  if (state.color !== 'all') sp.set('color', state.color);
  if (state.language !== 'all') sp.set('lang', state.language);
  if (state.favorites) sp.set('fav', '1');
  if (state.sort !== 'upload-newest') sp.set('sort', state.sort);
  if (state.groupBy !== 'none') sp.set('group', state.groupBy);
  if (state.page > 1) sp.set('page', String(state.page));
  if (state.limit !== 20) sp.set('limit', String(state.limit));
  if (state.tab !== 'gallery') sp.set('tab', state.tab);

  const qs = sp.toString();
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
    window.history.replaceState(null, '', nextUrl);
  }
}

export function useCatalogQuery(userId: string | null) {
  const [filters, setFilters] = useState<CatalogFilterState>(() => readStateFromUrl());
  const [data, setData] = useState<CatalogQueryResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(userId));
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // Sync filter changes to URLSearchParams
  useEffect(() => {
    writeStateToUrl(filters);
  }, [filters]);

  // Listen to browser back/forward
  useEffect(() => {
    const onPop = () => setFilters(readStateFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Fetch catalog from backend (250ms debounce for text search)
  useEffect(() => {
    if (!userId) {
      setData(null);
      setIsLoading(false);
      return;
    }

    const delayMs = filters.q ? 250 : 0;
    const timer = setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsLoading(true);
      setError(null);

      api
        .queryVideos(
          {
            q: filters.q,
            format: filters.format,
            folderId: filters.folderId,
            tag: filters.tag,
            category: filters.category,
            color: filters.color,
            language: filters.language,
            favorites: filters.favorites,
            sort: filters.sort,
            groupBy: filters.groupBy,
            page: filters.page,
            limit: filters.limit,
          },
          controller.signal,
        )
        .then((res) => {
          if (!controller.signal.aborted) {
            if (typeof res.catalogVersion === 'number') {
              lastVersionRef.current = res.catalogVersion;
            }
            setData(res);
          }
        })
        .catch((err: any) => {
          if (err?.name === 'AbortError' || controller.signal.aborted) return;
          setError(err?.message || 'Falha ao carregar catálogo');
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsLoading(false);
          }
        });
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [
    userId,
    filters.q,
    filters.format,
    filters.folderId,
    filters.tag,
    filters.category,
    filters.color,
    filters.language,
    filters.favorites,
    filters.sort,
    filters.groupBy,
    filters.page,
    filters.limit,
    refreshTick,
  ]);

  const updateFilters = useCallback(
    (patch: Partial<CatalogFilterState>, resetPage = true) => {
      setFilters((prev) => ({
        ...prev,
        ...patch,
        page: resetPage && patch.page === undefined ? 1 : patch.page ?? prev.page,
      }));
    },
    [],
  );

  const resetAllFilters = useCallback(() => {
    setFilters((prev) => ({
      ...prev,
      q: '',
      format: 'all',
      folderId: 'all',
      tag: null,
      category: 'all',
      color: 'all',
      language: 'all',
      favorites: false,
      groupBy: 'none',
      page: 1,
    }));
  }, []);

  const lastVersionRef = useRef<number>(0);

  const refetch = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const handleCatalogDelta = useCallback(
    (payload: { version?: number }) => {
      if (typeof payload?.version === 'number' && payload.version <= lastVersionRef.current) {
        return;
      }
      setRefreshTick((t) => t + 1);
    },
    [],
  );

  return {
    filters,
    updateFilters,
    resetAllFilters,
    data,
    isLoading,
    error,
    refetch,
    handleCatalogDelta,
  };
}
