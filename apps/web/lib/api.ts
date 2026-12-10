import type { ApiErrorBody } from '@citewise/shared';

/** Error thrown for any non-2xx API response. `body.error` carries extra fields (e.g. existingDocumentId). */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public body?: ApiErrorBody,
  ) {
    super(message);
  }
}

async function toError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => undefined)) as ApiErrorBody | undefined;
  const message = body?.error?.message ?? (res.status === 429 ? 'Too many requests. Please wait a moment.' : `Request failed (${res.status})`);
  return new ApiError(res.status, body?.error?.code ?? 'error', message, body);
}

/** Same-origin fetch to the API (proxied by Next.js), JSON in/out. Redirects to login on 401 unless opted out. */
export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown; allow401?: boolean } = {}): Promise<T> {
  const { json, allow401, ...rest } = init;
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...rest,
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401 && !allow401 && typeof window !== 'undefined' && !location.pathname.startsWith('/login')) {
    location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');
