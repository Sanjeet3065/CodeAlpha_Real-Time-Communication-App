import type {
  User,
  AuthResponse,
  RegisterData,
  LoginData,
  GoogleAuthData,
  GoogleAuthConfigResponse,
  UpdateProfileData,
  UpdateEmailData,
  UpdatePasswordData,
  ApiProblemDetails,
} from '@/types/auth';

const API_BASE_URL =
  (import.meta.env?.VITE_API_BASE_URL as string) || '/api/v1';

let inMemoryAccessToken: string | null = null;
let activeAuthRefreshPromise: Promise<AuthResponse> | null = null;
let persistRefreshAcrossSessions = true;

const REFRESH_TOKEN_STORAGE_KEY = 'cly_refresh_token';
const ACCESS_TOKEN_STORAGE_KEY = 'cly_access_token';

function readStoredValue(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage?.getItem(key) || window.sessionStorage?.getItem(key) || null;
  } catch {
    return null;
  }
}

function writeStoredValue(key: string, value: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (!value) {
      window.localStorage?.removeItem(key);
      window.sessionStorage?.removeItem(key);
      return;
    }
    if (persistRefreshAcrossSessions) {
      window.localStorage?.setItem(key, value);
      window.sessionStorage?.removeItem(key);
    } else {
      window.sessionStorage?.setItem(key, value);
      window.localStorage?.removeItem(key);
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readStoredRefreshToken(): string | null {
  return readStoredValue(REFRESH_TOKEN_STORAGE_KEY);
}

function writeStoredRefreshToken(token: string | null): void {
  writeStoredValue(REFRESH_TOKEN_STORAGE_KEY, token);
}

/**
 * Checks whether a JWT access token still has at least `minRemainingSeconds` before expiration.
 */
export function isAccessTokenFresh(token: string | null, minRemainingSeconds = 90): boolean {
  if (!token) return false;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64);
    const payload = JSON.parse(json) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 > Date.now() + minRemainingSeconds * 1000;
  } catch {
    return false;
  }
}

export const authStorage = {
  getAccessToken: (): string | null => {
    if (inMemoryAccessToken !== null) {
      return inMemoryAccessToken;
    }
    const persisted = readStoredValue(ACCESS_TOKEN_STORAGE_KEY);
    if (persisted) {
      inMemoryAccessToken = persisted;
    }
    return persisted;
  },
  setAccessToken: (token: string | null): void => {
    inMemoryAccessToken = token;
    writeStoredValue(ACCESS_TOKEN_STORAGE_KEY, token);
  },
  getRefreshToken: (): string | null => readStoredRefreshToken(),
  setRefreshToken: (token: string | null): void => {
    writeStoredRefreshToken(token);
  },
  setPersistSession: (persist: boolean): void => {
    persistRefreshAcrossSessions = persist;
  },
  isSessionPersistent: (): boolean => {
    try {
      if (typeof window !== 'undefined') {
        const hasSessionOnly =
          Boolean(window.sessionStorage?.getItem(REFRESH_TOKEN_STORAGE_KEY)) ||
          Boolean(window.sessionStorage?.getItem(ACCESS_TOKEN_STORAGE_KEY));
        if (hasSessionOnly) return false;
      }
    } catch {
      // Ignore storage access errors
    }
    return persistRefreshAcrossSessions;
  },
};

export class ApiError extends Error {
  status: number;
  code: string;
  errors?: Array<{ field: string; message: string }>;

  constructor(details: ApiProblemDetails) {
    super(details.message);
    this.name = 'ApiError';
    this.status = details.status;
    this.code = details.code;
    this.errors = details.errors;
  }
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  try {
    const data = await res.json();
    return new ApiError({
      status: data.status || res.status,
      code: data.code || 'UNKNOWN_ERROR',
      message: data.message || 'An unexpected error occurred.',
      errors: data.errors,
      timestamp: data.timestamp || new Date().toISOString(),
    });
  } catch {
    return new ApiError({
      status: res.status,
      code: 'NETWORK_OR_SERVER_ERROR',
      message: `Request failed with status ${res.status}`,
      timestamp: new Date().toISOString(),
    });
  }
}

const csrfHeaders: Record<string, string> = {
  'X-Requested-With': 'XMLHttpRequest',
  'X-CSRF-Protection': '1',
};

async function refreshAccessToken(): Promise<string | null> {
  try {
    const authRes = await authApi.refresh();
    return authRes.accessToken || null;
  } catch {
    return null;
  }
}

export async function fetchWithAuth(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(options.headers || {});
  const token = authStorage.getAccessToken();

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  // Attach anti-CSRF headers
  headers.set('X-Requested-With', 'XMLHttpRequest');
  headers.set('X-CSRF-Protection', '1');

  const mergedOptions: RequestInit = {
    ...options,
    headers,
    credentials: 'include',
  };

  let res = await fetch(url, mergedOptions);

  // If 401 and we have a potential session to refresh (never on password verification failures)
  if (res.status === 401 && !url.includes('/auth/login') && !url.includes('/auth/refresh')) {
    const errPayload = await res
      .clone()
      .json()
      .catch(() => null);
    if (errPayload?.code !== 'INVALID_CREDENTIALS') {
      const newToken = await refreshAccessToken();
      if (newToken) {
        headers.set('Authorization', `Bearer ${newToken}`);
        res = await fetch(url, {
          ...mergedOptions,
          headers,
        });
      }
    }
  }

  return res;
}

export const authApi = {
  async register(data: RegisterData): Promise<{ success: boolean; user: User; message: string }> {
    const res = await fetch(`${API_BASE_URL}/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...csrfHeaders,
      },
      body: JSON.stringify(data),
      credentials: 'include',
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    return res.json();
  },

  async login(data: LoginData): Promise<AuthResponse> {
    authStorage.setPersistSession(data.rememberMe !== false);
    const res = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...csrfHeaders,
      },
      body: JSON.stringify({ email: data.email, password: data.password }),
      credentials: 'include',
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    const authRes: AuthResponse = await res.json();
    authStorage.setAccessToken(authRes.accessToken);
    if (authRes.refreshToken) {
      authStorage.setRefreshToken(authRes.refreshToken);
    }
    return authRes;
  },

  async getGoogleConfig(): Promise<GoogleAuthConfigResponse> {
    const res = await fetch(`${API_BASE_URL}/auth/google/config`, {
      method: 'GET',
      credentials: 'include',
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    return res.json();
  },

  async googleLogin(data: GoogleAuthData): Promise<AuthResponse> {
    authStorage.setPersistSession(true);
    const res = await fetch(`${API_BASE_URL}/auth/google`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...csrfHeaders,
      },
      body: JSON.stringify(data),
      credentials: 'include',
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    const authRes: AuthResponse = await res.json();
    authStorage.setAccessToken(authRes.accessToken);
    if (authRes.refreshToken) {
      authStorage.setRefreshToken(authRes.refreshToken);
    }
    return authRes;
  },

  async refresh(): Promise<AuthResponse> {
    if (activeAuthRefreshPromise) {
      return activeAuthRefreshPromise;
    }

    const currentPromise: Promise<AuthResponse> = (async () => {
      const attemptRefresh = async (tokenOverride?: string | null): Promise<AuthResponse> => {
        const storedRefresh = tokenOverride ?? readStoredRefreshToken();
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders,
          },
          body: storedRefresh ? JSON.stringify({ refreshToken: storedRefresh }) : undefined,
          credentials: 'include',
        });

        if (!res.ok) {
          const apiErr = await parseErrorResponse(res);
          // If another tab just rotated our stored token within the 5s grace window, retry with the newer token
          if (apiErr.code === 'CONCURRENT_REFRESH' && storedRefresh) {
            await new Promise((resolve) => setTimeout(resolve, 350));
            const latestStored = readStoredRefreshToken();
            if (latestStored && latestStored !== storedRefresh) {
              return attemptRefresh(latestStored);
            }
          }
          authStorage.setAccessToken(null);
          if (
            (res.status === 401 || res.status === 403) &&
            apiErr.code !== 'CONCURRENT_REFRESH'
          ) {
            authStorage.setRefreshToken(null);
          }
          throw apiErr;
        }

        const authRes: AuthResponse = await res.json();
        authStorage.setAccessToken(authRes.accessToken);
        if (authRes.refreshToken) {
          authStorage.setRefreshToken(authRes.refreshToken);
        }
        return authRes;
      };

      try {
        return await attemptRefresh();
      } catch (err) {
        authStorage.setAccessToken(null);
        throw err;
      }
    })().finally(() => {
      if (activeAuthRefreshPromise === currentPromise) {
        activeAuthRefreshPromise = null;
      }
    });

    activeAuthRefreshPromise = currentPromise;
    return currentPromise;
  },

  async logout(): Promise<void> {
    activeAuthRefreshPromise = null;
    const storedRefresh = readStoredRefreshToken();
    try {
      await fetchWithAuth(`${API_BASE_URL}/auth/logout`, {
        method: 'POST',
        headers: csrfHeaders,
        body: storedRefresh ? JSON.stringify({ refreshToken: storedRefresh }) : undefined,
      });
    } finally {
      authStorage.setAccessToken(null);
      authStorage.setRefreshToken(null);
    }
  },

  async getMe(): Promise<User> {
    const res = await fetchWithAuth(`${API_BASE_URL}/users/me`);
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    return res.json();
  },

  async updateProfile(data: UpdateProfileData): Promise<User> {
    const res = await fetchWithAuth(`${API_BASE_URL}/users/me`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    const payload = await res.json();
    return (payload?.data ?? payload) as User;
  },

  async updateEmail(
    data: UpdateEmailData
  ): Promise<{ user: User; accessToken: string; refreshToken?: string }> {
    const res = await fetchWithAuth(`${API_BASE_URL}/users/me/email`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    const payload = await res.json();
    const result = (payload?.data ?? payload) as {
      user: User;
      accessToken: string;
      refreshToken?: string;
    };
    if (result?.accessToken) {
      authStorage.setAccessToken(result.accessToken);
    }
    if (result?.refreshToken) {
      authStorage.setRefreshToken(result.refreshToken);
    }
    return result;
  },

  async updatePassword(
    data: UpdatePasswordData
  ): Promise<{ user: User; accessToken: string; refreshToken?: string }> {
    const res = await fetchWithAuth(`${API_BASE_URL}/users/me/password`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    const payload = await res.json();
    const result = (payload?.data ?? payload) as {
      user: User;
      accessToken: string;
      refreshToken?: string;
    };
    if (result?.accessToken) {
      authStorage.setAccessToken(result.accessToken);
    }
    if (result?.refreshToken) {
      authStorage.setRefreshToken(result.refreshToken);
    }
    return result;
  },
};
