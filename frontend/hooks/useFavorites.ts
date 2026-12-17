import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

export function useFavorites(sub: string | null) {
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const favoritesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!sub) {
      const empty = new Set<string>();
      favoritesRef.current = empty;
      setFavorites(empty);
      return;
    }
    api
      .getFavorites()
      .then((ids) => {
        const next = new Set(ids);
        favoritesRef.current = next;
        setFavorites(next);
      })
      .catch((err) => console.warn('Erro ao carregar favoritos:', err));
  }, [sub]);

  const toggle = useCallback(async (id: string) => {
    const prev = favoritesRef.current;
    const next = new Set(prev);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }

    favoritesRef.current = next;
    setFavorites(next);

    try {
      await api.setFavorites([...next]);
    } catch (err) {
      favoritesRef.current = prev;
      setFavorites(prev);
      console.warn('Erro ao salvar favoritos:', err);
    }
  }, []);

  return { favorites, toggle };
}
