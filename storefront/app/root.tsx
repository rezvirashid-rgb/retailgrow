import type { CSSProperties, ReactNode } from 'react';
import { isRouteErrorResponse, Links, Meta, Outlet, Scripts, ScrollRestoration, useRouteError, useRouteLoaderData, redirect, type LoaderFunctionArgs } from 'react-router';
import { Frame } from './components/frame';
import { load } from './lib/api.server';
import { on } from './lib/format';
import { BagProvider } from './lib/shop';
import type { Info } from './lib/types';
import { DECIDE } from './three/mode';
import './styles.css';

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url), preview = url.searchParams.get('preview');
  const info = await load<Info>(request, '/info');
  // A preview link from the back office is remembered for an hour and then removed from the address.
  if (preview) { url.searchParams.delete('preview'); throw redirect(url.pathname + url.search, { headers: { 'Set-Cookie': `preview=${encodeURIComponent(preview)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600` } }); }
  return { info, origin: `${url.protocol}//${request.headers.get('host')}` };
}
export const shouldRevalidate = () => false;
export const headers = () => ({ 'Cache-Control': 'private, no-cache' });
export function Layout({ children }: { children: ReactNode }) {
  const t = (useRouteLoaderData('root') as { info: Info } | undefined)?.info.theme;
  return <html lang="en" suppressHydrationWarning style={t ? ({ '--brand': t.primary, '--on-brand': on(t.primary), '--accent': t.accent, '--on-accent': on(t.accent) } as CSSProperties) : undefined}>
    <head><meta charSet="utf-8" /><script dangerouslySetInnerHTML={{ __html: DECIDE }} /><meta name="viewport" content="width=device-width, initial-scale=1" />{t && <meta name="theme-color" content={t.primary} />}<link rel="icon" href="data:," /><Meta /><Links /></head>
    <body>{children}<ScrollRestoration /><Scripts /></body>
  </html>;
}
export default function App() { return <BagProvider><Frame><Outlet /></Frame></BagProvider>; }
export function ErrorBoundary() {
  const e = useRouteError(), info = (useRouteLoaderData('root') as { info: Info } | undefined)?.info, known = isRouteErrorResponse(e) ? (e.data as { code?: string; message?: string }) : null;
  const title = known?.code === 'SHOP_CLOSED' ? 'This shop is closed for now' : known?.code === 'NO_SHOP' ? 'There is no shop at this address' : isRouteErrorResponse(e) && e.status === 404 ? 'We could not find that page' : 'Something went wrong';
  const body = <div className="wrap py-24 text-center"><title>{title}</title><h1 className="text-3xl font-bold">{title}</h1><p className="mx-auto mt-3 max-w-md text-soft">{known?.code === 'SHOP_CLOSED' ? 'Please come back soon.' : known?.message ?? 'Please try again in a moment.'}</p>{info && <a href="/" className="btn-brand mt-6">Go to the shop</a>}</div>;
  return info ? <BagProvider><Frame>{body}</Frame></BagProvider> : body;
}
