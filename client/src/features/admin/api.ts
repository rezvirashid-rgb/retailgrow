import { ApiError, qs, type Meta } from '@/services/api';
/** The platform console signs in separately from shops. Its token lives in memory only and lasts 15 minutes. */
let token: string | null = null, onExpired: () => void = () => {};
export const whenExpired = (fn: () => void) => { onExpired = fn; };
export const leave = () => { token = null; };
async function call(method: string, path: string, body?: unknown): Promise<{ data: any; meta: Meta | null }> {
  let r: Response;
  try { r = await fetch(`/api/v1/platform${path}`, { method, signal: AbortSignal.timeout(60_000), credentials: 'omit', headers: { 'x-requested-with': 'retailflow', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new ApiError(0, 'OFFLINE', 'Could not reach the server. Check your connection and try again.', null, null); }
  const j = await r.json().catch(() => null); if (r.ok && j) return { data: j.data, meta: j.meta };
  if (r.status === 401 && path !== '/login') onExpired();
  throw new ApiError(r.status, j?.error?.code ?? 'HTTP_ERROR', r.status === 401 && path !== '/login' ? 'Sign in again to carry on.' : j?.message ?? 'The server had a problem. Try again in a moment.', j?.error?.details, j?.correlationId ?? null);
}
export const admin = {
  get: async <T = any>(p: string, q?: Parameters<typeof qs>[0]): Promise<T> => (await call('GET', p + qs(q))).data,
  list: (p: string, q?: Parameters<typeof qs>[0]) => call('GET', p + qs(q)),
  post: async <T = any>(p: string, b: unknown = {}): Promise<T> => (await call('POST', p, b)).data,
  put: async <T = any>(p: string, b: unknown): Promise<T> => (await call('PUT', p, b)).data,
  async signIn(email: string, password: string): Promise<string> { const d = (await call('POST', '/login', { email, password })).data; token = d.accessToken; return d.name; },
};
