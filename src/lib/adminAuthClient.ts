let memoryToken: string | null = null;

type AuthListener = (event: { type: 'token' | 'unauthorized'; token: string | null; needsSetup?: boolean }) => void;
const listeners = new Set<AuthListener>();

export function getAdminToken(): string | null {
  return memoryToken;
}

export function setAdminToken(token: string | null): void {
  memoryToken = token;
  for (const fn of listeners) {
    fn({ type: 'token', token });
  }
}

export function clearAdminToken(): void {
  setAdminToken(null);
}

export function subscribeAdminAuth(listener: AuthListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Safe fetch wrapper that attaches the in-memory Bearer token to same-origin /api/* calls
 * and notifies UI listeners when a protected endpoint returns 401.
 * Never mutates window.fetch (which is getter-only inside sandboxed iframe environments)
 * and never persists tokens in localStorage or sessionStorage.
 */
export async function adminFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const isApiCall = rawUrl.startsWith('/api/') || (origin !== '' && rawUrl.includes(`${origin}/api/`));
  const isAuthEndpoint = rawUrl.includes('/api/auth/');
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const isMutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';

  let nextInit = init;
  if (isApiCall && memoryToken) {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (!headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${memoryToken}`);
    }
    nextInit = { ...init, headers };
  }

  const res = await fetch(input, nextInit);

  if (isApiCall && !isAuthEndpoint && isMutating && res.status === 401) {
    let needsSetup = false;
    try {
      const cloned = res.clone();
      const data = (await cloned.json()) as { needsSetup?: boolean };
      needsSetup = Boolean(data.needsSetup);
    } catch {
      // Ignore non-JSON body
    }
    for (const fn of listeners) {
      fn({ type: 'unauthorized', token: null, needsSetup });
    }
  }

  return res;
}

/**
 * No-op retained for backward compatibility. Prefer calling adminFetch directly
 * because window.fetch is read-only inside some embedded preview environments.
 */
export function installAdminFetchBridge(): void {
  // Intentionally empty — never assign to window.fetch.
}
