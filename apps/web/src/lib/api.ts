import type { ApiError } from '@poligon/shared';

/** An error answer from the API, with its machine-readable code and per-field messages. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** Fired when an API call answers 401: the session the page thinks it has is gone. */
export const UNAUTHORIZED_EVENT = 'poligon:unauthorized';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function request<T>(
  method: Method,
  path: string,
  body?: unknown,
  keepalive = false,
): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {}, keepalive };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiRequestError(0, 'network', 'Poslužitelj nije dostupan. Provjerite vezu.');
  }
  if (res.status === 204) return undefined as T;
  const type = res.headers.get('content-type') ?? '';
  const data: unknown = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    // The session ended on the server (expired, logged out elsewhere): let the session check again.
    if (res.status === 401 && !path.startsWith('/auth/')) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    const err = (data as Partial<ApiError>)?.error;
    throw new ApiRequestError(
      res.status,
      err?.code ?? 'error',
      err?.message ?? `Greška ${res.status}`,
      err?.fields,
      data,
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  /** A PATCH that still completes while the tab closes (small bodies only). */
  patchKeepalive: (path: string, body: unknown) => request<void>('PATCH', path, body, true),
  delete: <T = void>(path: string) => request<T>('DELETE', path),
  upload: <T>(path: string, form: FormData) => request<T>('POST', path, form),
};

/** Build a query string from defined values. */
export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

/** POST that answers with a file (PDF); errors are parsed like any other API error. */
export async function postForBlob(path: string, body: unknown): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(0, 'network', 'Poslužitelj nije dostupan. Provjerite vezu.');
  }
  if (res.ok) return res.blob();
  const data = (await res.json().catch(() => null)) as Partial<ApiError> | null;
  throw new ApiRequestError(
    res.status,
    data?.error?.code ?? 'error',
    data?.error?.message ?? `Greška ${res.status}`,
    data?.error?.fields,
    data,
  );
}

/** GET a file (PDF) as a blob, for showing it from a blob: URL. */
export async function getBlob(path: string): Promise<Blob> {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin' });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as Partial<ApiError> | null;
    throw new ApiRequestError(
      res.status,
      data?.error?.code ?? 'error',
      data?.error?.message ?? `Greška ${res.status}`,
    );
  }
  return res.blob();
}
