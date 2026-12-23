/** The one place that talks to the server. Keeps the access token in memory only, and renews it before or after it lapses. */
export interface FieldError { field: string; message: string }
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: unknown, readonly correlationId: string | null) { super(message); }
  get fields(): FieldError[] { return Array.isArray(this.details) ? this.details.filter((d): d is FieldError => !!d?.field && !!d?.message) : []; }
}
export interface Meta { page: number; limit: number; total: number; [k: string]: unknown }
export interface Reply<T> { data: T; meta: Meta | null }

const BASE = '/api/v1';
let token: string | null = null, expires = 0, storeId: number | null = null, onSignedOut: () => void = () => {};
export const setStoreHeader = (id: number | null) => { storeId = id; };
export const whenSignedOut = (fn: () => void) => { onSignedOut = fn; };
const take = (t: { accessToken: string; expiresIn: number } | null) => { token = t?.accessToken ?? null; expires = t ? Date.now() + t.expiresIn * 1000 : 0; };

async function request(method: string, path: string, body: unknown, headers: Record<string, string>, signal?: AbortSignal): Promise<Response> {
  const form = body instanceof FormData;
  try {
    return await fetch(BASE + path, { method, signal, credentials: 'same-origin', headers: { 'x-requested-with': 'retailflow', ...(body !== undefined && !form ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(storeId ? { 'x-store-id': String(storeId) } : {}), ...headers }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'OFFLINE', 'Could not reach the server. Check your connection and try again.', null, null);
  }
}
async function unwrap(r: Response): Promise<Reply<any>> {
  const j = await r.json().catch(() => null);
  if (r.ok && j) return { data: j.data, meta: j.meta };
  throw new ApiError(r.status, j?.error?.code ?? 'HTTP_ERROR', j?.message ?? (r.status >= 500 ? 'The server had a problem. Try again in a moment.' : 'That request was not accepted.'), j?.error?.details, j?.correlationId ?? r.headers.get('x-correlation-id'));
}

/** The refresh cookie changes on every use and is shared between tabs, so only one tab may renew at a time. */
let renewing: Promise<boolean> | null = null;
export function renew(): Promise<boolean> {
  const run = async () => {
    const r = await request('POST', '/auth/refresh', undefined, {});
    if (r.ok) { take((await unwrap(r)).data); return true; }
    if (r.status === 401 || r.status === 403) { take(null); return false; }
    return unwrap(r).then(() => false);
  };
  renewing ??= (navigator.locks ? navigator.locks.request('rf-refresh', run) : run()).finally(() => { renewing = null; });
  return renewing;
}
async function send(method: string, path: string, body?: unknown, o: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Response> {
  const own = path.startsWith('/auth/login') || path.startsWith('/public');
  if (!own && token && Date.now() > expires - 30_000) await renew().catch(() => false);
  let r = await request(method, path, body, o.headers ?? {}, o.signal);
  if (r.status === 401 && !own && !path.startsWith('/auth/logout')) {
    if (await renew()) r = await request(method, path, body, o.headers ?? {}, o.signal);
    else onSignedOut();
  }
  return r;
}
type Query = Record<string, string | number | boolean | null | undefined>;
export const qs = (q?: Query) => { const s = new URLSearchParams(); for (const k in q) if (q[k] !== undefined && q[k] !== null && q[k] !== '') s.set(k, String(q[k])); const t = s.toString(); return t ? `?${t}` : ''; };
const json = async <T>(m: string, p: string, b?: unknown, o?: { headers?: Record<string, string>; signal?: AbortSignal }): Promise<T> => (await unwrap(await send(m, p, b, o))).data;
export const api = {
  get: <T = any>(path: string, query?: Query, signal?: AbortSignal) => json<T>('GET', path + qs(query), undefined, { signal }),
  list: async <T = any>(path: string, query?: Query, signal?: AbortSignal): Promise<Reply<T[]>> => unwrap(await send('GET', path + qs(query), undefined, { signal })),
  /** Pass a key for anything that moves money or stock: a repeat with the same key has no second effect. */
  post: <T = any>(path: string, body: unknown = {}, key?: string, /** Acts in this store instead of the one picked at the top of the page. */ store?: number) => json<T>('POST', path, body, { headers: { ...(key ? { 'idempotency-key': key } : {}), ...(store ? { 'x-store-id': String(store) } : {}) } }),
  patch: <T = any>(path: string, body: unknown) => json<T>('PATCH', path, body),
  put: <T = any>(path: string, body: unknown) => json<T>('PUT', path, body),
  del: <T = any>(path: string) => json<T>('DELETE', path),
  async download(path: string, query?: Query) {
    const r = await send('GET', path + qs({ ...query, format: 'csv' })); if (!r.ok) await unwrap(r);
    const name = /filename="?([^";]+)/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'export.csv', url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement('a'), { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  /** Ends every other session and carries on with a new token. */
  async changePassword(current: string, password: string) { take(await json('POST', '/auth/change-password', { current, password })); },
  async signIn(body: { email: string; password: string; code?: string }) { take(await json('POST', '/auth/login', body)); },
  async signOut() { try { await send('POST', '/auth/logout'); } finally { take(null); } },
};
