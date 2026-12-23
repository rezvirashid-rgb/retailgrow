import type { Request } from 'express';
import { z } from 'zod';
import { limiter } from '../../middleware/common';
import { rule } from '../../shared/errors';
import { defineRoutes, id, optText, Raw, text } from '../../shared/http';
import { shopOf } from './host';
import { openMedia } from './media';
import * as svc from './shop.service';

/** What visitors of online shops use. The shop comes from the web address; answers hold published facts only. */
export const { router, route } = defineRoutes('/shop');
router.use(limiter('shop', 600, 60));
router.post('/session/code', limiter('shopcode', 12, 600)); router.post('/session', limiter('shopsignin', 30, 600)); router.post('/orders', limiter('shoporder', 20, 600));

const shopper = async (req: Request) => { const ref = await shopOf(req); return { ref, me: await svc.shopperOf(ref, req.get('x-shopper')) }; };
const signedIn = async (req: Request) => { const { ref, me } = await shopper(req); return { ref, me: svc.mustBe(me) }; };
const many = z.union([z.string(), z.array(z.string())]).transform((v) => ([] as string[]).concat(v).slice(0, 30).map((x) => x.slice(0, 80)));
const find = z.object({ q: z.string().trim().max(100).optional(), category: z.string().max(120).optional(), brand: many.optional(), /** Name:Value, repeated. */ o: many.optional(), min: z.coerce.number().min(0).optional(), max: z.coerce.number().min(0).optional(), inStock: z.enum(['1']).optional(), storeId: id.optional(), sort: z.enum(['relevance', 'new', 'price', '-price', 'rating']).optional(), page: z.coerce.number().int().min(1).max(1000).default(1), limit: z.coerce.number().int().min(1).max(60).default(24) });
const items = z.array(z.object({ variantId: id, quantity: z.number().int().min(1).max(99) })).max(60), address = z.object({ line: optText(200), city: optText(80), region: optText(60), postalCode: optText(20) });
const bag = { items, coupons: z.array(z.string().trim().min(1).max(40)).max(5).optional(), fulfilment: z.enum(['DELIVERY', 'PICKUP']).optional(), storeId: id.nullish(), address: address.nullish() };
const email = z.string().trim().toLowerCase().email('Enter a valid email').max(200), phone = z.string().trim().regex(/^\+?[\d\s()-]{6,24}$/, 'Enter a valid phone number');

route({ method: 'get', path: '/info', tag: 'Shop', summary: 'The shop, its rooms and how it sells', auth: 'public', handler: async ({ req }) => svc.info(await shopOf(req, { browse: true })) });
route({ method: 'get', path: '/products', tag: 'Shop', summary: 'Browse, search and filter', auth: 'public', query: find, handler: async ({ req, query }) => {
  const { o, inStock, ...q } = query as unknown as z.output<typeof find>, options: Record<string, string[]> = {}; for (const x of o ?? []) { const n = x.indexOf(':'); if (n > 0) (options[x.slice(0, n)] ??= []).push(x.slice(n + 1)); }
  return svc.browse(await shopOf(req, { browse: true }), { ...q, options, inStock: !!inStock }); } });
route({ method: 'get', path: '/suggest', tag: 'Shop', summary: 'Suggestions while typing', auth: 'public', query: z.object({ q: text(60) }), handler: async ({ req, query }) => svc.suggest(await shopOf(req, { browse: true }), query.q) });
route({ method: 'get', path: '/products/:slug', tag: 'Shop', summary: 'One product with live price and stock', auth: 'public', handler: async ({ req, raw }) => svc.product(await shopOf(req, { browse: true }), raw.slug) });
route({ method: 'get', path: '/cards', tag: 'Shop', summary: 'Several products by number', auth: 'public', query: z.object({ ids: z.string().regex(/^\d{1,15}(,\d{1,15}){0,59}$/) }), handler: async ({ req, query }) => svc.cards(await shopOf(req, { browse: true }), query.ids.split(',').map(Number)) });
route({ method: 'get', path: '/policies/:name', tag: 'Shop', summary: 'Returns, delivery, privacy, terms or about', auth: 'public', handler: async ({ req, raw }) => svc.policy(await shopOf(req, { browse: true }), raw.name) });
route({ method: 'get', path: '/sitemap', tag: 'Shop', summary: 'Every public page', auth: 'public', handler: async ({ req }) => svc.sitemap(await shopOf(req)) });
route({ method: 'get', path: '/media/:token/:name', tag: 'Shop', summary: 'A published picture or 3D model', auth: 'public', handler: async ({ raw }) => { const f = await openMedia(raw.token, raw.name); return new Raw((res) => { res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.type(f.mime).send(f.data); }); } });
route({ method: 'post', path: '/hits', tag: 'Shop', summary: 'Count a visit. No personal data', auth: 'public', body: z.object({ kind: z.enum(['VISIT', 'CHECKOUT', 'ROOM']), label: z.string().max(100).optional() }), handler: async ({ req, body }) => { svc.hit(await shopOf(req), body.kind, body.kind === 'ROOM' ? body.label : ''); return null; } });

route({ method: 'post', path: '/quote', tag: 'Shop', summary: 'Price a bag', auth: 'public', body: z.object(bag), handler: async ({ req, body }) => { const { ref, me } = await shopper(req); return svc.quote(ref, me, body); } });
route({ method: 'get', path: '/cart/:token', tag: 'Shop', summary: 'The saved bag of a browser', auth: 'public', handler: async ({ req, raw }) => { const { ref, me } = await shopper(req); if (!z.uuid().safeParse(raw.token).success) return { items: [], coupons: [] }; return svc.openCart(ref, me, raw.token); } });
route({ method: 'put', path: '/cart/:token', tag: 'Shop', summary: 'Save and price a bag', auth: 'public', body: z.object({ ...bag, email: email.nullish(), remindOk: z.boolean().optional() }), handler: async ({ req, raw, body }) => { const { ref, me } = await shopper(req); return svc.saveCart(ref, me, { ...body, token: z.uuid().parse(raw.token) }); } });

const pay = z.object({ type: z.enum(['COD', 'STORE', 'MANUAL', 'ONLINE', 'NONE']), gatewayId: id.optional(), code: z.string().max(30).optional(), reference: z.string().trim().max(60).optional() });
route({ method: 'post', path: '/orders', tag: 'Shop', summary: 'Place an order. Sending the same ref again returns the first order', auth: 'public', status: 201, body: z.object({ ...bag, items: items.min(1, 'Your bag is empty'), ref: z.uuid(), cart: z.uuid().nullish(), fulfilment: z.enum(['DELIVERY', 'PICKUP']), name: text(100), phone, email: email.nullish(), pay, points: z.number().int().min(1).max(1e7).optional(), total: z.number().min(0).max(1e11), note: optText(300), giftNote: optText(300), marketing: z.boolean().optional() }),
  handler: async ({ req, body }) => { const { ref, me } = await shopper(req); return svc.place(ref, me, body, (req as any).correlationId, req.ip ?? null); } });
route({ method: 'get', path: '/orders/:token', tag: 'Shop', summary: 'Follow an order', auth: 'public', handler: async ({ req, raw }) => svc.track(await shopOf(req), raw.token) });
route({ method: 'post', path: '/orders/:token/check', tag: 'Shop', summary: 'Ask the payment company again', auth: 'public', handler: async ({ req, raw }) => svc.track(await shopOf(req), raw.token, true) });
route({ method: 'post', path: '/orders/:token/pay', tag: 'Shop', summary: 'Pay an order online', auth: 'public', body: z.object({ gatewayId: id }), handler: async ({ req, raw, body }) => svc.payOnline(await shopOf(req), raw.token, body.gatewayId) });
route({ method: 'post', path: '/orders/:token/cancel', tag: 'Shop', summary: 'Cancel an order that is not paid or packed', auth: 'public', handler: async ({ req, raw }) => svc.cancel(await shopOf(req), raw.token) });

route({ method: 'post', path: '/session/code', tag: 'Shop', summary: 'Send a sign-in code', auth: 'public', body: z.object({ contact: text(200) }), handler: async ({ req, body }) => svc.sendCode(await shopOf(req), body.contact) });
route({ method: 'post', path: '/session', tag: 'Shop', summary: 'Sign in with a code', auth: 'public', body: z.object({ contact: text(200), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6 digits'), name: optText(100) }), handler: async ({ req, body }) => svc.signIn(await shopOf(req), body) });
route({ method: 'delete', path: '/session', tag: 'Shop', summary: 'Sign out', auth: 'public', handler: async ({ req }) => { const ref = await shopOf(req), t = req.get('x-shopper'); if (t) await svc.signOut(ref, t); return null; } });
route({ method: 'get', path: '/me', tag: 'Shop', summary: 'My details, orders, points and wish list', auth: 'public', handler: async ({ req }) => { const { ref, me } = await signedIn(req); return svc.account(ref, me); } });
route({ method: 'patch', path: '/me', tag: 'Shop', summary: 'Change my details', auth: 'public', body: z.object({ name: text(100).optional(), email: email.optional(), phone: phone.optional(), consents: z.array(z.object({ channel: z.enum(['EMAIL', 'SMS', 'WHATSAPP']), granted: z.boolean() })).max(3).optional() }), handler: async ({ req, body }) => { const { ref, me } = await signedIn(req); return svc.saveAccount(ref, me, body); } });
route({ method: 'put', path: '/me/wishlist/:productId', tag: 'Shop', summary: 'Keep a product', auth: 'public', handler: async ({ req, params }) => { const { ref, me } = await signedIn(req); return svc.wish(ref, me, params.productId, true); } });
route({ method: 'delete', path: '/me/wishlist/:productId', tag: 'Shop', summary: 'Stop keeping a product', auth: 'public', handler: async ({ req, params }) => { const { ref, me } = await signedIn(req); return svc.wish(ref, me, params.productId, false); } });
route({ method: 'get', path: '/me/reviews/:productId', tag: 'Shop', summary: 'May I review this?', auth: 'public', handler: async ({ req, params }) => { const { ref, me } = await signedIn(req); return svc.reviewState(ref, me, params.productId); } });
route({ method: 'post', path: '/me/reviews/:productId', tag: 'Shop', summary: 'Review something I bought', auth: 'public', status: 201, body: z.object({ rating: z.number().int().min(1).max(5), body: optText(2000), name: optText(60) }), handler: async ({ req, params, body }) => { const { ref, me } = await signedIn(req); if (/https?:\/\//i.test(body.body ?? '')) throw rule('NO_LINKS', 'Please write your review without links'); return svc.review(ref, me, params.productId, body); } });
