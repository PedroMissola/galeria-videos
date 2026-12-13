import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';

export function useFavorites(sub: string | null) {
  const [favorites, setFavorites] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!sub) {
      setFavorites(new Set());
      return;
    }
    api.getFavorites()
      .then((ids) => setFavorites(new Set(ids)))
      .catch((err) => console.warn('Erro ao carregar favoritos:', err));
  }, [sub]);

  const toggle = useCallback(async (id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      api.setFavorites([...next]).catch(console.warn);
      return next;
    });
  }, []);

  return { favorites, toggle };
}