import { data } from 'react-router';
const API = process.env.SHOP_API ?? 'http://127.0.0.1:4000/api/v1';
const read = (request: Request, name: string) => request.headers.get('cookie')?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
export class ShopError extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }
/** A read from the shop API on behalf of the visitor: same shop address, same session. */
export async function ask<T>(request: Request, path: string): Promise<T> {
  const headers: Record<string, string> = { 'x-shop-host': request.headers.get('host') ?? '', 'x-forwarded-for': request.headers.get('x-client-ip') ?? '' };
  const token = read(request, 'shopper'), preview = new URL(request.url).searchParams.get('preview') ?? read(request, 'preview'); if (token) headers['x-shopper'] = token; if (preview) headers['x-shop-preview'] = preview;
  const res = await fetch(`${API}/shop${path}`, { headers, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const body: any = await res?.json().catch(() => null);
  if (!res || !body) throw new ShopError(502, 'OFFLINE', 'The shop cannot be reached right now.');
  if (!res.ok) throw new ShopError(res.status, body.error?.code ?? 'ERROR', body.message ?? body.error?.message ?? 'Something went wrong');
  return body.data as T;
}
/** For loaders: the refusal becomes the page's status. */
export const load = <T>(request: Request, path: string) => ask<T>(request, path).catch((e) => { if (e instanceof ShopError) throw data({ code: e.code, message: e.message }, { status: e.status }); throw e; });
