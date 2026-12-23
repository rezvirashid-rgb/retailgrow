import type { LoaderFunctionArgs } from 'react-router';
export const loader = ({ request }: LoaderFunctionArgs) => new Response(`User-agent: *\nDisallow: /bag\nDisallow: /checkout\nDisallow: /account\nDisallow: /order/\nSitemap: ${new URL(request.url).protocol}//${request.headers.get('host')}/sitemap.xml\n`, { headers: { 'Content-Type': 'text/plain' } });
