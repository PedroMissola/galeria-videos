import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  authClient,
  signInWithGoogle,
  connectGoogleDrive,
  signOutUser,
  type AppUser,
} from '../services/auth';
import { api, type DriveAuthStatus } from '../services/api';
import { clearAllUserLocalCache } from '../services/ndiBroadcast';

const DEFAULT_DRIVE_STATUS: DriveAuthStatus = {
  connected: false,
  hasDriveScope: false,
  hasRefreshToken: false,
  expiresAt: null,
  needsReconnect: false,
};

export function useAuth() {
  const { data: sessionData, isPending, error: sessionError } = authClient.useSession();
  const [driveStatus, setDriveStatus] = useState<DriveAuthStatus>(DEFAULT_DRIVE_STATUS);
  const [isCheckingDrive, setIsCheckingDrive] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const user: AppUser | null = useMemo(() => {
    const u = (sessionData as any)?.user;
    if (!u) return null;
    return {
      id: u.id,
      sub: u.id,
      email: u.email,
      name: u.name,
      picture: u.image ?? undefined,
    };
  }, [sessionData]);

  const refreshDriveStatus = useCallback(async () => {
    if (!user?.id) {
      setDriveStatus(DEFAULT_DRIVE_STATUS);
      return;
    }
    setIsCheckingDrive(true);
    try {
      const status = await api.getDriveStatus();
      setDriveStatus(status);
    } catch {
      // Keep current state on transient failure
    } finally {
      setIsCheckingDrive(false);
    }
  }, [user?.id]);

  useEffect(() => {
    refreshDriveStatus();
  }, [refreshDriveStatus]);

  useEffect(() => {
    const onDriveReconnectNeeded = () => {
      setDriveStatus((prev) => ({ ...prev, connected: false, needsReconnect: true }));
    };
    window.addEventListener('drive:reconnect-required', onDriveReconnectNeeded);
    return () => window.removeEventListener('drive:reconnect-required', onDriveReconnectNeeded);
  }, []);

  const signIn = useCallback(async () => {
    setIsLoggingIn(true);
    setActionError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      const msg = (e as Error).message || 'Falha ao iniciar autenticação com Google';
      setActionError(msg);
      setIsLoggingIn(false);
      throw e;
    }
  }, []);

  const connectDrive = useCallback(async () => {
    setActionError(null);
    try {
      await connectGoogleDrive();
    } catch (e) {
      const msg = (e as Error).message || 'Falha ao autorizar Google Drive';
      setActionError(msg);
      throw e;
    }
  }, []);

  const disconnectDrive = useCallback(async () => {
    await api.disconnectDrive();
    await refreshDriveStatus();
  }, [refreshDriveStatus]);

  const signOut = useCallback(async () => {
    clearAllUserLocalCache();
    await signOutUser();
    setDriveStatus(DEFAULT_DRIVE_STATUS);
  }, []);

  return {
    user,
    isAuthenticated: Boolean(user),
    isChecking: isPending,
    isLoggingIn,
    error: actionError || (sessionError ? sessionError.message : null),
    driveConnected: driveStatus.connected,
    driveNeedsReconnect: Boolean(user && driveStatus.needsReconnect),
    isCheckingDrive,
    driveStatus,
    refreshDriveStatus,
    signIn,
    connectDrive,
    disconnectDrive,
    signOut,
  };
}
