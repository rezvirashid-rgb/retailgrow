import type { LoaderFunctionArgs } from 'react-router';
import { load } from '../lib/api.server';
const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
export async function loader({ request }: LoaderFunctionArgs) {
  const s = await load<{ url: string; categories: string[]; products: { slug: string; at: string | null }[] }>(request, '/sitemap');
  const url = (path: string, at?: string | null) => `<url><loc>${esc(s.url + path)}</loc>${at ? `<lastmod>${at.slice(0, 10)}</lastmod>` : ''}</url>`;
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[url('/'), url('/shop'), ...s.categories.map((c) => url(`/c/${c}`)), ...s.products.map((p) => url(`/p/${p.slug}`, p.at))].join('')}</urlset>`, { headers: { 'Content-Type': 'application/xml' } });
}
