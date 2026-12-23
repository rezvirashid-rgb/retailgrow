// The storefront server: renders pages and passes the browser's shop calls on to the API. It holds no secrets and no database.
import { createRequestHandler } from '@react-router/express';
import compression from 'compression';
import express from 'express';
import { Readable } from 'node:stream';

const API = process.env.SHOP_API ?? 'http://127.0.0.1:4000/api/v1', PORT = Number(process.env.PORT ?? 3000), SECURE = process.env.COOKIE_SECURE !== 'false';
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 0));
app.use(compression());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  // Only this server may say who is asking.
  req.headers['x-client-ip'] = req.ip ?? ''; next();
});
app.get('/health', (_req, res) => void res.send('ok'));
app.use('/assets', express.static('build/client/assets', { immutable: true, maxAge: '1y' }));
app.use(express.static('build/client', { maxAge: '1h' }));

const cookie = (req, name) => req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const keep = (res, value, days) => res.append('Set-Cookie', `shopper=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${SECURE ? '; Secure' : ''}`);
/** /api-shop/* and /shop/media/* go to the API with the shop's address and, for a signed-in shopper, their session. */
async function forward(req, res, path) {
  const write = !['GET', 'HEAD'].includes(req.method);
  // Another website must not be able to act with this browser's session.
  if (write && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return void res.status(403).json({ error: { code: 'ORIGIN', message: 'Request refused' } });
  const headers = { 'x-shop-host': req.headers.host ?? '', 'x-forwarded-for': req.ip ?? '' };
  for (const h of ['content-type', 'accept', 'x-shop-preview']) if (req.headers[h]) headers[h] = req.headers[h];
  const token = cookie(req, 'shopper'), preview = cookie(req, 'preview'); if (token) headers['x-shopper'] = token; if (preview) headers['x-shop-preview'] = preview;
  try {
    const up = await fetch(`${API}/shop${path}`, { method: req.method, headers, body: write ? Readable.toWeb(req) : undefined, duplex: 'half', signal: AbortSignal.timeout(30_000) });
    res.status(up.status); for (const h of ['content-type', 'cache-control', 'retry-after']) { const v = up.headers.get(h); if (v) res.setHeader(h, v); }
    // The session token stays in a cookie that page scripts cannot read.
    if (path === '/session' && req.method === 'POST' && up.ok) { const body = await up.json(); keep(res, body.data.token, body.data.days); delete body.data.token; res.append('Set-Cookie', `signed=1; Path=/; SameSite=Lax; Max-Age=${body.data.days * 86400}${SECURE ? '; Secure' : ''}`); return void res.json(body); }
    if (path === '/session' && req.method === 'DELETE') { keep(res, '', 0); res.append('Set-Cookie', 'signed=; Path=/; Max-Age=0'); }
    if (!up.body) return void res.end();
    Readable.fromWeb(up.body).pipe(res);
  } catch { res.status(502).json({ error: { code: 'OFFLINE', message: 'The shop cannot be reached right now. Please try again.' } }); }
}
app.use('/api-shop', (req, res) => forward(req, res, req.url));
app.use('/shop/media', (req, res) => forward(req, res, `/media${req.url}`));
app.use(createRequestHandler({ build: await import('./build/server/index.js') }));
app.listen(PORT, () => console.log(`Storefront on ${PORT}, API ${API}`));
