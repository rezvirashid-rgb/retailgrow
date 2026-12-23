import { z } from 'zod';
import { limiter } from '../../middleware/common';
import { day, defineRoutes, id, optText, quantity, rowVer, text } from '../../shared/http';
import { payments } from '../sales/sales.routes';
import * as keyring from './keys.service';
import * as repo from './developer.repo';
import * as svc from './developer.service';

export const { router, route } = defineRoutes('');
const perm = 'integrations.manage' as const, tag = 'Developers', keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
route({ method: 'get', path: '/api-keys', tag, summary: 'API keys', perm, handler: async ({ db }) => ({ scopes: keyring.SCOPES, topics: svc.TOPICS, keys: await repo.keys(db) }) });
route({ method: 'post', path: '/api-keys', tag, summary: 'Create an API key. The key is shown only in this answer.', perm, feature: 'api', status: 201, body: z.object({ name: text(80), storeId: id, scopes: z.array(z.enum(keys(keyring.SCOPES))).min(1), expiresAt: day.nullish() }), handler: ({ db, body }) => keyring.createKey(db, body) });
route({ method: 'delete', path: '/api-keys/:id', tag, summary: 'Revoke an API key', perm, handler: ({ db, params }) => keyring.revokeKey(db, params.id) });

const endpoint = z.object({ name: text(80), url: text(500), topics: z.array(z.enum(keys(svc.TOPICS))).min(1), status: z.enum(['ACTIVE', 'PAUSED']).optional(), rowVer });
route({ method: 'get', path: '/webhook-endpoints', tag, summary: 'Addresses that receive events', perm, handler: ({ db }) => repo.endpoints(db) });
route({ method: 'post', path: '/webhook-endpoints', tag, summary: 'Add an address. Its signing secret is shown only in this answer.', perm, feature: 'webhooks', status: 201, body: endpoint, handler: ({ db, body }) => svc.saveEndpoint(db, null, body) });
route({ method: 'put', path: '/webhook-endpoints/:id', tag, summary: 'Change an address', perm, feature: 'webhooks', body: endpoint, handler: ({ db, params, body }) => svc.saveEndpoint(db, params.id, body) });
route({ method: 'delete', path: '/webhook-endpoints/:id', tag, summary: 'Remove an address', perm, handler: ({ db, params }) => svc.removeEndpoint(db, params.id) });
route({ method: 'post', path: '/webhook-endpoints/:id/secret', tag, summary: 'Replace the signing secret', perm, feature: 'webhooks', handler: ({ db, params }) => svc.newSecret(db, params.id) });
route({ method: 'post', path: '/webhook-endpoints/:id/test', tag, summary: 'Send a test event', perm, feature: 'webhooks', handler: ({ db, params }) => svc.ping(db, params.id) });
route({ method: 'get', path: '/webhook-deliveries', tag, summary: 'What was sent', perm, list: true, query: z.object({ endpointId: id.optional(), status: z.enum(['PENDING', 'DELIVERED', 'FAILED']).optional() }), handler: ({ db, query }) => repo.deliveries(db, query) });
route({ method: 'get', path: '/webhook-deliveries/:id', tag, summary: 'One delivery with its content', perm, handler: ({ db, params }) => db.get('WebhookDeliveries', params.id, 'Delivery') });
route({ method: 'post', path: '/webhook-deliveries/:id/retry', tag, summary: 'Send it again', perm, feature: 'webhooks', handler: ({ db, params }) => svc.redeliver(db, params.id) });

// The public API. Callers sign in with an API key, which belongs to one store.
router.use('/ext', limiter('ext', 300, 60, 'user'));
const pub = 'Public API', key = { auth: 'key' as const, feature: 'api' };
const person = z.object({ name: text(160), phone: optText(30), email: z.string().trim().toLowerCase().email().max(200).nullish() });
route({ ...key, method: 'get', path: '/ext/products', tag: pub, summary: 'Products with price and stock, 1,000 at a time. Pass `next` as `after` to continue, or look one up by SKU or barcode with `code`.', perm: 'catalog.read', query: z.object({ after: z.coerce.number().int().min(0).optional(), code: z.string().max(60).optional() }), handler: ({ db, query }) => svc.products(db, query) });
route({ ...key, method: 'post', path: '/ext/customers', tag: pub, summary: 'Find a customer by phone or email, or add one', perm: 'customers.write', body: person, handler: ({ db, body }) => svc.findOrAddCustomer(db, body) });
route({ ...key, method: 'post', path: '/ext/orders', tag: pub, summary: 'Create an order and reserve its stock. Sending the same externalRef again returns the first order.', perm: 'orders.write', body: z.object({ externalRef: text(80), customerId: id.nullish(), customer: person.nullish(), items: z.array(z.object({ sku: z.string().trim().min(1).max(60).optional(), variantId: id.optional(), quantity }).refine((x) => x.sku || x.variantId, 'Send a sku or a variantId')).min(1).max(200),
  fulfilment: z.enum(['PICKUP', 'DELIVERY']).default('DELIVERY'), address: optText(400), region: optText(60), jurisdictions: z.array(z.string().max(60)).max(10).nullish(), promisedAt: day.nullish(), coupons: z.array(z.string().max(30)).max(10).optional(), payments: payments.optional(), note: optText(500) }), handler: ({ db, body }) => svc.createOrder(db, body) });
route({ ...key, method: 'get', path: '/ext/orders', tag: pub, summary: 'Find an order by your reference', perm: 'orders.read', query: z.object({ externalRef: text(80) }), handler: ({ db, query }) => svc.orderByRef(db, query.externalRef) });
route({ ...key, method: 'get', path: '/ext/orders/:id', tag: pub, summary: 'One order', perm: 'orders.read', handler: ({ db, params }) => svc.order(db, params.id) });
route({ ...key, method: 'post', path: '/ext/orders/:id/cancel', tag: pub, summary: 'Cancel an order that has not shipped', perm: 'orders.write', body: z.object({ note: optText(300) }), handler: ({ db, params, body }) => svc.cancelOrder(db, params.id, body.note) });
