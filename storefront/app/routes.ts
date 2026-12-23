import { index, route, type RouteConfig } from '@react-router/dev/routes';
export default [
  index('routes/home.tsx'),
  route('shop', 'routes/listing.tsx', { id: 'all' }),
  route('c/:slug', 'routes/listing.tsx', { id: 'category' }),
  route('search', 'routes/listing.tsx', { id: 'search' }),
  route('p/:slug', 'routes/product.tsx'),
  route('bag', 'routes/bag.tsx'),
  route('checkout', 'routes/checkout.tsx'),
  route('order/:token', 'routes/order.tsx'),
  route('account', 'routes/account.tsx'),
  route('help/:name', 'routes/help.tsx'),
  route('sitemap.xml', 'routes/sitemap.ts'),
  route('robots.txt', 'routes/robots.ts'),
  route('*', 'routes/missing.tsx'),
] satisfies RouteConfig;
