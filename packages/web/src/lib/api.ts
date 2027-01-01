import type { ApiErrorBody } from '@sonovavi/core/browser';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type QueryValue = string | number | boolean | undefined | null;

export function withQuery(path: string, query?: object): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query) as [string, QueryValue][]) {
    if (value !== undefined && value !== null && value !== '')
      params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiError(
      0,
      'offline',
      'Der Server antwortet nicht. Läuft er noch, und bist du im selben Netz?',
    );
  }
  if (response.status === 204) return undefined as T;
  const type = response.headers.get('content-type') ?? '';
  const payload: unknown = type.includes('json')
    ? await response.json().catch(() => undefined)
    : undefined;
  if (!response.ok) {
    const error = (payload as ApiErrorBody | undefined)?.error;
    if (response.status === 401) window.dispatchEvent(new Event('abgemeldet'));
    throw new ApiError(
      response.status,
      error?.code ?? 'unknown',
      error?.message ?? 'Da ist etwas schiefgegangen.',
    );
  }
  return payload as T;
}

export const api = {
  get: <T>(path: string, query?: object) =>
    request<T>('GET', withQuery(path, query)),
  post: <T = void>(path: string, body?: unknown) =>
    request<T>('POST', path, body ?? {}),
  put: <T = void>(path: string, body?: unknown) =>
    request<T>('PUT', path, body ?? {}),
  patch: <T = void>(path: string, body?: unknown) =>
    request<T>('PATCH', path, body ?? {}),
  delete: <T = void>(path: string, body?: unknown) =>
    request<T>('DELETE', path, body),
};

/** Bildadresse in passender Größe; der Server rechnet das Bild klein. */
export function sized(url: string | undefined, width: number): string {
  if (!url) return '';
  if (!url.startsWith('/api/images/')) return url;
  // Wenige feste Stufen halten den Bildspeicher auf dem Server klein.
  const wanted = width * Math.min(2, window.devicePixelRatio || 1);
  const step =
    [160, 240, 360, 480, 720, 960, 1280, 1920, 2560].find((s) => s >= wanted) ??
    3840;
  return `${url}${url.includes('?') ? '&' : '?'}w=${step}`;
}
