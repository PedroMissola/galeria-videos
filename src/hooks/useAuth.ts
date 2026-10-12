import { useCallback, useEffect, useState } from 'react';
import {
  initAuth,
  googleSignIn,
  logout,
  getAccessToken,
  onTokenExpired,
  type AppUser,
} from '../services/auth';

export function useAuth() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const offAuth = initAuth((currentUser) => {
      setUser(currentUser);
      setAccessToken(getAccessToken());
      setIsChecking(false);
    });

    const offExpire = onTokenExpired(() => {
      setAccessToken(null);
    });

    return () => {
      offAuth();
      offExpire();
    };
  }, []);

  const signIn = useCallback(async () => {
    setIsLoggingIn(true);
    setError(null);
    try {
      const res = await googleSignIn();
      setUser(res.user);
      setAccessToken(res.accessToken);
      return res;
    } catch (e) {
      const msg = (e as Error).message || 'Falha ao autenticar com Google';
      setError(msg);
      throw e;
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
  }, []);

  return {
    user,
    accessToken,
    isChecking,
    isLoggingIn,
    error,
    signIn,
    signOut,
  };
}