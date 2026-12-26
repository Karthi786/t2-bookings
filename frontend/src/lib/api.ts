import { API_URL } from './env';

const TOKEN_STORAGE_KEY = 't2_oms_access_token';
const REFRESH_TOKEN_STORAGE_KEY = 't2_oms_refresh_token';
const SESSION_EXPIRES_AT_KEY = 't2_oms_session_expires_at';
const USER_STORAGE_KEY = 't2_oms_user';

export const SESSION_MAX_AGE_MS = 15 * 24 * 60 * 60 * 1000; // 15 days

function readStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function getSessionDeadlineMs(): number | null {
  const raw = readStorage(SESSION_EXPIRES_AT_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function isSessionHardExpired(): boolean {
  const deadline = getSessionDeadlineMs();
  if (deadline === null) {
    if (readStorage(TOKEN_STORAGE_KEY) || readStorage(REFRESH_TOKEN_STORAGE_KEY)) {
      clearStoredSession();
      return true;
    }
    return false;
  }
  if (Date.now() >= deadline) {
    clearStoredSession();
    return true;
  }
  return false;
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  if (isSessionHardExpired()) return null;
  return readStorage(TOKEN_STORAGE_KEY);
}

export function getStoredRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  if (isSessionHardExpired()) return null;
  return readStorage(REFRESH_TOKEN_STORAGE_KEY);
}

export function setStoredSession(
  token: string,
  userJson: string,
  refreshToken?: string,
  sessionDeadlineMs?: number
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    window.localStorage.setItem(USER_STORAGE_KEY, userJson);
    if (refreshToken) {
      window.localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken);
    }
    const existingDeadline = getSessionDeadlineMs();
    const nextDeadline =
      sessionDeadlineMs ??
      (existingDeadline && existingDeadline > Date.now()
        ? existingDeadline
        : Date.now() + SESSION_MAX_AGE_MS);
    window.localStorage.setItem(SESSION_EXPIRES_AT_KEY, String(nextDeadline));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearStoredSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(SESSION_EXPIRES_AT_KEY);
    window.localStorage.removeItem(USER_STORAGE_KEY);
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    window.sessionStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let onUnauthorizedCallback: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorizedCallback = fn;
}

let refreshInFlight: Promise<string | null> | null = null;

export async function tryRefreshAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (refreshInFlight) return refreshInFlight;

  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) {
    clearStoredSession();
    return null;
  }

  refreshInFlight = (async () => {
    try {
      const existingDeadline = getSessionDeadlineMs();
      if (existingDeadline !== null && Date.now() >= existingDeadline) {
        clearStoredSession();
        return null;
      }

      const res = await fetch(`${API_URL}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ refreshToken }),
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          clearStoredSession();
        }
        return null;
      }

      const payload = (await res.json()) as {
        user?: unknown;
        session?: { accessToken?: string; refreshToken?: string };
      };
      const nextAccess = payload.session?.accessToken;
      if (!nextAccess) {
        clearStoredSession();
        return null;
      }

      setStoredSession(
        nextAccess,
        JSON.stringify(payload.user ?? null),
        payload.session?.refreshToken ?? refreshToken,
        existingDeadline ?? Date.now() + SESSION_MAX_AGE_MS
      );
      return nextAccess;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { auth?: boolean } = {}
): Promise<T> {
  const { auth = true, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('Content-Type') && rest.body) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (auth) {
    const token = getStoredToken();
    if (token) {
      reqHeaders.set('Authorization', `Bearer ${token}`);
    }
  }

  let res = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers: reqHeaders,
    cache: 'no-store',
  });

  if (res.status === 401 && auth) {
    const refreshedToken = await tryRefreshAccessToken();
    if (refreshedToken) {
      const retryHeaders = new Headers(reqHeaders);
      retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
      res = await fetch(`${API_URL}${path}`, {
        ...rest,
        headers: retryHeaders,
        cache: 'no-store',
      });
    }
  }

  if (res.status === 401 && auth && onUnauthorizedCallback) {
    clearStoredSession();
    onUnauthorizedCallback();
  }

  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      payload = (await res.json()) as typeof payload;
    } catch {
      // Non-JSON error response
    }
    throw new ApiError(
      res.status,
      payload.error?.code ?? 'REQUEST_FAILED',
      payload.error?.message ?? `Request failed (${res.status})`,
      payload.error?.details
    );
  }

  return (await res.json()) as T;
}

/**
 * Fetches a binary file (CSV, XLSX, PDF) with Bearer authorization and triggers
 * a safe browser download.
 */
export async function downloadAuthorizedFile(path: string, fallbackName: string): Promise<void> {
  const token = getStoredToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let res = await fetch(`${API_URL}${path}`, {
    headers,
    cache: 'no-store',
  });

  if (res.status === 401) {
    const refreshedToken = await tryRefreshAccessToken();
    if (refreshedToken) {
      const retryHeaders = new Headers(headers);
      retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
      res = await fetch(`${API_URL}${path}`, {
        headers: retryHeaders,
        cache: 'no-store',
      });
    }
  }

  if (res.status === 401 && onUnauthorizedCallback) {
    clearStoredSession();
    onUnauthorizedCallback();
    throw new ApiError(401, 'UNAUTHENTICATED', 'Session expired. Please log in again.');
  }

  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody.error?.message) msg = errBody.error.message;
    } catch {
      // ignore
    }
    throw new ApiError(res.status, 'DOWNLOAD_FAILED', msg);
  }

  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1]?.replace(/[^a-zA-Z0-9._-]/g, '_') || fallbackName;

  const blob = await res.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1500);
}
