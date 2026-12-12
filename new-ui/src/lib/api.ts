/**
 * Client for the WakaTrade API (backend/README.md). Requests go to /api/v1 on
 * the same origin (Vite proxies it in development), with the session cookie.
 * Money fields end in `Kobo` and are integers; use `naira()` to display them.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** Machine-readable code from the API, e.g. CART_CHANGED, VALIDATION. */
    readonly code: string | undefined,
    message: string,
    readonly body: Record<string, unknown>,
  ) {
    super(message);
  }

  /** Per-field validation messages, keyed like `name` or `variants[0].sku`. */
  get fieldErrors(): Record<string, string> {
    return (this.body.errors as Record<string, string> | undefined) ?? {};
  }
}

const BASE = '/api/v1';

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let res: Response;
  // Files go as multipart form data; the browser sets that content type itself.
  const form = init.body instanceof FormData;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: init.body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : form ? (init.body as FormData) : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'Can’t reach WakaTrade. Check your connection and try again.', {});
  }
  const text = await res.text();
  const body = (text ? safeJson(text) : {}) as Record<string, unknown>;
  if (!res.ok) {
    const raw = body.message;
    const message = Array.isArray(raw)
      ? raw.join(' ')
      : typeof raw === 'string'
        ? raw
        : res.status >= 500
          ? 'Something went wrong on our side. Please try again.'
          : 'That didn’t work. Please try again.';
    throw new ApiError(res.status, body.code as string | undefined, message, body);
  }
  return body as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

/** Kobo from the API → whole naira for `formatNaira`. */
export const naira = (kobo: number) => kobo / 100;
/** Naira typed by a person → kobo for the API. */
export const toKobo = (naira: number) => Math.round(naira * 100);

export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Please try again.';
