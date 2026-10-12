export interface AppUser {
  sub: string;
  email?: string;
  name?: string;
  picture?: string;
}

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

// Resolve Client ID from env or fallback to project Google OAuth Client ID
export const GOOGLE_CLIENT_ID =
  (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID ||
  '612325707487-5js8neerps8uuiil5t2k62tcl7q6o3ic.apps.googleusercontent.com';

const AUTH_SESSION_STORAGE_KEY = 'galeria_auth_session_v1';

/* ------------------- Script loader for Google GIS ------------------- */

let gsiLoadedPromise: Promise<void> | null = null;

export function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if ((window as any).google?.accounts?.oauth2) return Promise.resolve();
  if (gsiLoadedPromise) return gsiLoadedPromise;

  gsiLoadedPromise = new Promise((resolve, reject) => {
    // Check if already in DOM
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Falha ao carregar GIS')));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Falha ao carregar script do Google Identity Services'));
    document.head.appendChild(script);
  });

  return gsiLoadedPromise;
}

/* ----------------- Token Management with Persistent Cache ----------------- */

interface TokenEntry {
  token: string;
  expiresAt: number;
}

interface StoredSession {
  token: string;
  expiresAt: number;
  user: AppUser;
  savedAt: number;
}

let driveToken: TokenEntry | null = null;
let currentUser: AppUser | null = null;

const expiryListeners = new Set<() => void>();
const authStateListeners = new Set<(user: AppUser | null) => void>();
let expiryTimer: ReturnType<typeof setTimeout> | null = null;

// Track if session expired to show a clear banner and prompt
let sessionExpiredReason: string | null = null;

export function getSessionExpiredReason(): string | null {
  return sessionExpiredReason;
}

export function clearSessionExpiredReason(): void {
  sessionExpiredReason = null;
}

export function isTokenExpired(): boolean {
  return Boolean(currentUser && (!driveToken || driveToken.expiresAt <= Date.now()));
}

export function onTokenExpired(cb: () => void): () => void {
  expiryListeners.add(cb);
  return () => {
    expiryListeners.delete(cb);
  };
}

export function getAccessToken(): string | null {
  if (driveToken && driveToken.expiresAt > Date.now()) {
    return driveToken.token;
  }
  return null;
}

export function getCurrentUser(): AppUser | null {
  return currentUser;
}

export function markTokenExpired(reason?: string): void {
  driveToken = null;
  sessionExpiredReason =
    reason || 'Sua sessão com o Google Drive expirou. Clique em Reconectar para renovar o acesso.';

  expiryListeners.forEach((fn) => {
    try {
      fn();
    } catch (err) {
      console.warn('Error in token expiry listener:', err);
    }
  });

  authStateListeners.forEach((fn) => {
    try {
      fn(currentUser);
    } catch (err) {
      console.warn('Error in auth state listener:', err);
    }
  });
}

function scheduleExpiry() {
  if (expiryTimer) clearTimeout(expiryTimer);
  if (!driveToken) return;

  const delay = Math.max(0, driveToken.expiresAt - Date.now());
  expiryTimer = setTimeout(() => {
    markTokenExpired();
  }, delay);
}

// 1. Initial rehydration from persistent cache (prevents getting logged out on reload)
function loadPersistedSession(): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return;

    const session: StoredSession = JSON.parse(raw);
    if (!session || !session.user) return;

    currentUser = session.user;

    // Check if token is still unexpired
    if (session.token && session.expiresAt && session.expiresAt > Date.now()) {
      driveToken = {
        token: session.token,
        expiresAt: session.expiresAt,
      };
      scheduleExpiry();
    } else {
      // Token is expired, but keep the user identity so UI greets user and prompts for 1-click renewal
      driveToken = null;
      sessionExpiredReason =
        'Sua sessão com o Google Drive expirou. Conecte-se novamente com 1 clique para continuar.';
    }
  } catch (err) {
    console.warn('Erro ao restaurar sessão de login do cache:', err);
  }
}

// Execute immediately when module is imported
loadPersistedSession();

function setSession(token: string, expiresInSec: number, user: AppUser) {
  // Use full duration returned by Google OAuth (typically 3600 seconds)
  const durationMs = Math.max(60000, (expiresInSec || 3600) * 1000);
  const expiresAt = Date.now() + durationMs;

  driveToken = {
    token,
    expiresAt,
  };
  currentUser = user;
  sessionExpiredReason = null;

  // Save to persistent localStorage cache
  try {
    const payload: StoredSession = {
      token,
      expiresAt,
      user,
      savedAt: Date.now(),
    };
    localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {
    console.warn('Falha ao persistir sessão no localStorage:', e);
  }

  scheduleExpiry();

  authStateListeners.forEach((fn) => {
    try {
      fn(currentUser);
    } catch (err) {
      console.warn('Error in auth state listener:', err);
    }
  });
}

/* ----------------------------- Auth Lifecycle ----------------------------- */

export function initAuth(cb: (user: AppUser | null) => void): () => void {
  authStateListeners.add(cb);

  // Emit current state immediately
  cb(currentUser);

  return () => {
    authStateListeners.delete(cb);
  };
}

/**
 * Trigger official Google GIS OAuth2 popup flow
 */
export async function googleSignIn(): Promise<{ user: AppUser; accessToken: string }> {
  await loadGsiScript();

  const google = (window as any).google;
  if (!google?.accounts?.oauth2) {
    throw new Error('Google Identity Services não está disponível.');
  }

  return new Promise((resolve, reject) => {
    let tokenClient: any = null;

    try {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: SCOPES,
        callback: async (tokenResponse: any) => {
          if (tokenResponse.error) {
            reject(new Error(`Erro Google Auth: ${tokenResponse.error_description || tokenResponse.error}`));
            return;
          }

          const accessToken = tokenResponse.access_token;
          const expiresIn = Number(tokenResponse.expires_in) || 3600;

          try {
            // Retrieve user profile from Google userinfo
            const userinfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${accessToken}` },
            });

            if (!userinfoRes.ok) {
              throw new Error('Falha ao obter perfil do usuário');
            }

            const profile = await userinfoRes.json();
            const user: AppUser = {
              sub: profile.sub,
              email: profile.email,
              name: profile.name,
              picture: profile.picture,
            };

            clearSessionExpiredReason();
            setSession(accessToken, expiresIn, user);
            resolve({ user, accessToken });
          } catch (err) {
            reject(err);
          }
        },
        error_callback: (err: any) => {
          reject(new Error(`Falha no popup Google: ${err?.message || 'Login cancelado'}`));
        },
      });

      // Use prompt: 'consent' for explicit and reliable authentication flow
      // We rely on the tokenClient Promise callback, avoiding window.closed cross-origin inspection
      tokenClient.requestAccessToken({ prompt: 'consent' });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Logs out and clears all in-memory and persistent session cache
 */
export async function logout(): Promise<void> {
  const token = driveToken?.token;
  driveToken = null;
  currentUser = null;

  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  if (silentRefreshTimer) {
    clearTimeout(silentRefreshTimer);
    silentRefreshTimer = null;
  }

  // Clear persistent cache
  try {
    localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {}

  if (token && typeof window !== 'undefined') {
    const google = (window as any).google;
    if (google?.accounts?.oauth2?.revoke) {
      google.accounts.oauth2.revoke(token, () => {
        // revoked
      });
    }
  }

  authStateListeners.forEach((fn) => {
    try {
      fn(null);
    } catch {}
  });
  expiryListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}