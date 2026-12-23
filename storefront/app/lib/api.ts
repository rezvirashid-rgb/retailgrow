export class ApiError extends Error { constructor(readonly code: string, message: string, readonly details?: { field?: string; message: string }[]) { super(message); } }
/** A hint only: it says whether it is worth asking for the shopper's own details. */
export const signedIn = () => document.cookie.split('; ').includes('signed=1');
/** Calls made by the browser. They go to the storefront's own address, which passes them on. */
export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api-shop${path}`, { method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => null);
  const json: any = await res?.json().catch(() => null);
  if (!res || !json) throw new ApiError('OFFLINE', 'No connection. Check your internet and try again.');
  if (!res.ok) throw new ApiError(json.error?.code ?? 'ERROR', json.message ?? json.error?.message ?? 'Something went wrong', Array.isArray(json.error?.details) ? json.error.details : undefined);
  return json.data as T;
}
