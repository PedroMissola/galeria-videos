import { createAuthClient } from 'better-auth/react';

export interface AppUser {
  id: string;
  sub: string;
  email?: string;
  name?: string;
  picture?: string;
}

// Purge legacy localStorage OAuth token storage from previous GIS implementation
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('galeria_auth_session_v1');
  } catch {
    // ignore storage access errors
  }
}

export const authClient = createAuthClient({
  baseURL: typeof window !== 'undefined' ? window.location.origin : undefined,
  fetchOptions: {
    credentials: 'include',
  },
});

export async function signInWithGoogle(): Promise<void> {
  const result = (await authClient.signIn.social({
    provider: 'google',
    callbackURL: window.location.href,
  })) as { error?: { message?: string } } | undefined;
  if (result?.error) {
    throw new Error(result.error.message || 'Falha ao iniciar autenticação com Google.');
  }
}

export async function connectGoogleDrive(): Promise<void> {
  const result = (await authClient.linkSocial({
    provider: 'google',
    scopes: ['https://www.googleapis.com/auth/drive.readonly'],
    callbackURL: window.location.href,
  })) as { error?: { message?: string } } | undefined;
  if (result?.error) {
    throw new Error(result.error.message || 'Falha ao autorizar Google Drive.');
  }
}

export async function signOutUser(): Promise<void> {
  const result = (await authClient.signOut({})) as { error?: { message?: string } } | undefined;
  if (result?.error) {
    throw new Error(result.error.message || 'Falha ao encerrar sessão.');
  }
}
