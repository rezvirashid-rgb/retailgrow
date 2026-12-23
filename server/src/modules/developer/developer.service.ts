import { requireFeature } from '../../middleware/auth';
import { every, on, onAny } from '../../jobs/registry';
import { storeOf } from '../../shared/context';
import { decrypt, encrypt, hmacHex, randomToken } from '../../shared/crypto';
import { AppError, notFound, rule } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import { catalogPage, codeLookup } from '../catalog/catalog.service';
import * as customers from '../customers/customers.service';
import { checkUrl, OutboundError, send } from '../integrations/outbound';
import { notifyHolders } from '../notifications/notifications.service';
import * as orders from '../sales/orders.service';
import type { PaymentInput } from '../sales/sales.service';
import { storeContext } from '../countries/countries.service';
import * as repo from './developer.repo';

// ---- What a key may do
export async function products(db: Uow, q: { after?: number; code?: string }) {
  const rows = q.code ? await codeLookup(db, storeOf(db.ctx), q.code) : await catalogPage(db, storeOf(db.ctx), q.after ?? 0);
  return { items: rows.map((v: Row) => ({ variantId: v.variantId, productId: v.productId, sku: v.sku, barcode: v.barcode, title: v.title, variant: v.name, unit: v.unit, category: v.categoryName, price: v.price, available: v.trackStock ? v.available : null, imageUrl: v.imageUrl })), next: !q.code && rows.length === 1000 ? (rows[rows.length - 1] as Row).variantId as number : null };
}
export interface Person { name: string; phone?: string | null; email?: string | null }
export async function findOrAddCustomer(db: Uow, i: Person): Promise<{ id: number; created: boolean }> {
  if (!i.phone && !i.email) throw rule('CONTACT_REQUIRED', 'Send a phone number or an email');
  try { return { id: (await customers.create(db, { ...i, source: 'API' })).id, created: true }; }
  // Duplicates are found before anything is written, so it is safe to carry on in the same transaction.
  catch (e: any) { if (e instanceof AppError && e.code === 'DUPLICATE_CUSTOMER') return { id: (e.details as any).matches[0].id, created: false }; throw e; }
}
export interface ApiOrder { externalRef: string; customerId?: number | null; customer?: Person | null; items: { sku?: string; variantId?: number; quantity: string }[]; fulfilment: 'PICKUP' | 'DELIVERY'; address?: string | null; region?: string | null; jurisdictions?: string[] | null; promisedAt?: string | null; coupons?: string[]; payments?: PaymentInput[]; note?: string | null }
/** The caller's own reference makes an order unique: sending it again returns the first order. Prices always come from us. */
export async function createOrder(db: Uow, i: ApiOrder) {
  const had = await repo.orderByRef(db, i.externalRef); if (had) return { ...await order(db, had.id), created: false };
  const skus = i.items.flatMap((x) => (x.sku ? [x.sku] : [])), known = new Map((skus.length ? await repo.variantsBySku(db, skus) : []).map((v) => [v.sku.toUpperCase(), v.id]));
  const items = i.items.map((x) => { const variantId = x.variantId ?? known.get(x.sku!.toUpperCase()); if (!variantId) throw rule('UNKNOWN_SKU', `No product has the SKU ${x.sku}`, { sku: x.sku }); return { variantId, quantity: x.quantity }; });
  if (!i.customerId && !i.customer) throw rule('CUSTOMER_REQUIRED', 'Send a customer or a customerId');
  const { pack } = await storeContext(db, storeOf(db.ctx));
  if (i.payments?.some((p) => pack.tenders.find((t) => t.code === p.method)?.kind === 'CASH')) throw rule('CASH_NOT_ALLOWED', 'Cash can only be taken at a till');
  const customerId = i.customerId ?? (await findOrAddCustomer(db, i.customer!)).id;
  const o = await orders.createOrder(db, storeOf(db.ctx), { items, customerId, coupons: i.coupons, fulfilment: i.fulfilment, address: i.address, contactName: i.customer?.name, contactPhone: i.customer?.phone, buyer: i.region ? { region: i.region } : undefined, jurisdictions: i.jurisdictions, promisedAt: i.promisedAt, payments: i.payments, note: i.note, channel: 'API', externalRef: i.externalRef }, null);
  return { ...await order(db, o.id), created: true };
}
export async function order(db: Uow, id: number) {
  const o = await repo.orderSummary(db, id); if (!o || !([] as number[]).concat(db.ctx.perms.get('orders.read') as number[]).includes(o.storeId)) throw notFound('Order');
  return { ...o, lines: (await orders.lines(db, id)).map((l) => ({ variantId: l.variantId, sku: l.sku, title: l.title, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })) };
}
export async function orderByRef(db: Uow, ref: string) { const o = await repo.orderByRef(db, ref); if (!o) throw notFound('Order'); return order(db, o.id); }
export async function cancelOrder(db: Uow, id: number, note?: string | null) { const o = await order(db, id); if ((o as Row).channel !== 'API') throw rule('NOT_YOURS', 'Only orders made through the API can be cancelled here'); await orders.act(db, id, { action: 'cancel', note: note ?? 'Cancelled through the API' }); return order(db, id); }

// ---- Outgoing webhooks
export const TOPICS = { 'order.created': 'A new order', 'order.status': 'An order was packed, shipped, completed or cancelled', 'payment.received': 'An online payment arrived', 'sale.completed': 'A sale was made', 'return.completed': 'Goods came back and were refunded', 'customer.created': 'A new customer' } as const;
export type Topic = keyof typeof TOPICS;
const GIVE_UP = 15, aad = (tenantId: number) => `webhook-out:${tenantId}`;
export const signature = (secret: string, at: number, body: string) => `t=${at},v1=${hmacHex(secret, `${at}.${body}`)}`;
async function describe(db: Uow, topic: Topic, p: any): Promise<unknown> {
  if (topic === 'sale.completed') return repo.saleSummary(db, p.saleId);
  if (topic === 'return.completed') return repo.returnSummary(db, p.returnId);
  if (topic === 'customer.created') return repo.customerSummary(db, p.customerId);
  return { ...(p.orderId ? await repo.orderSummary(db, p.orderId) : {}), ...(topic === 'order.status' ? { status: p.status } : {}), ...(p.amount ? { amount: p.amount } : {}) };
}
async function queue(db: Uow, endpointIds: number[], eventId: string, topic: string, data: unknown) {
  const body = JSON.stringify({ id: eventId, type: topic, createdAt: new Date().toISOString(), data });
  let first: number | undefined;
  for (const endpointId of endpointIds) { const id = await repo.addDelivery(db, { endpointId, eventId, topic, body }); if (id) { first ??= id; await db.emit('webhook.deliver', { deliveryId: id }); } }
  return first;
}
onAny(async (ctx, p, m) => {
  if (!Object.hasOwn(TOPICS, m.topic)) return;
  await withTenant(ctx, async (db) => { const to = (await repo.listening(db, m.topic)).map((e) => e.id); if (to.length) await queue(db, to, `evt_${m.key.replace(':', '_')}`, m.topic, await describe(db, m.topic as Topic, p)); });
});
/** Sends one delivery. A failed one is thrown back so the queue tries again later, with longer waits each time. */
on('webhook.deliver', async (ctx, p, m) => {
  const x = await withTenant(ctx, async (db) => { const d = await db.find('WebhookDeliveries', p.deliveryId); return d ? { d, e: await db.get('WebhookEndpoints', d.endpointId) } : null; });
  if (!x || x.d.status === 'DELIVERED' || x.e.status === 'DELETED') return;
  if (x.e.status === 'PAUSED' && !p.force) return void await withTenant(ctx, (db) => db.update('WebhookDeliveries', x.d.id, { Status: 'FAILED', Error: 'The address was paused' }));
  const at = Math.floor(Date.now() / 1000); let status: number | null = null, error: string | null = null, again = true;
  try {
    const r = await send('POST', x.e.url, { 'content-type': 'application/json', 'x-retailflow-event': x.d.topic, 'x-retailflow-delivery': x.d.eventId, 'x-retailflow-signature': signature(decrypt(x.e.secretEnc, aad(ctx.tenantId)), at, x.d.body) }, x.d.body);
    status = r.status; if (r.status < 200 || r.status > 299) { error = `The address answered ${r.status}`; again = r.status !== 410; }
  } catch (e) { if (!(e instanceof OutboundError)) throw e; error = e.message; again = e.retry; }
  const failed = await withTenant(ctx, async (db) => {
    const patch = { Attempts: x.d.attempts + 1, HttpStatus: status, Error: error?.slice(0, 300) ?? null };
    if (!error) { await db.update('WebhookDeliveries', x.d.id, { ...patch, Status: 'DELIVERED', DeliveredAt: new Date() }); await repo.succeeded(db, x.e.id); return false; }
    await db.update('WebhookDeliveries', x.d.id, { ...patch, Status: again && m.attempt < 6 ? 'PENDING' : 'FAILED' });
    const e = await repo.failed(db, x.e.id, error, GIVE_UP);
    if (e.status === 'PAUSED' && e.n === GIVE_UP) await notifyHolders(db, 'integrations.manage', null, { type: 'SYSTEM', title: `Webhooks to ${e.name} are paused after ${GIVE_UP} failures in a row`, body: error, link: '/developers', key: `webhook.paused:${x.e.id}:${x.d.id}` });
    return again;
  });
  if (failed) throw new Error(`Webhook ${x.d.id}: ${error}`);
});
every('webhooks.purge', 24 * 60, (ctx) => withTenant(ctx, repo.purge));

export interface EndpointInput { name: string; url: string; topics: Topic[]; status?: 'ACTIVE' | 'PAUSED'; rowVer?: string | null }
const check = (url: string) => { try { return checkUrl(url).toString(); } catch (e) { throw rule('BAD_URL', (e as Error).message); } };
export async function saveEndpoint(db: Uow, id: number | null, i: EndpointInput) {
  requireFeature(db.ctx, 'webhooks'); const row = { Name: i.name, Url: check(i.url), TopicsJson: JSON.stringify([...new Set(i.topics)]) };
  if (id) { await live(db, id); await db.update('WebhookEndpoints', id, { ...row, Status: i.status, ...(i.status === 'ACTIVE' ? { FailuresInRow: 0 } : {}) }, i.rowVer); await db.audit('UPDATE', 'WebhookEndpoints', id, { after: i }); return { id }; }
  const secret = `whsec_${randomToken(24)}`; id = await db.insert('WebhookEndpoints', { ...row, SecretEnc: encrypt(secret, aad(db.ctx.tenantId)), CreatedBy: db.ctx.userId }); await db.audit('CREATE', 'WebhookEndpoints', id, { after: i });
  return { id, secret };
}
async function live(db: Uow, id: number) { const e = await db.get('WebhookEndpoints', id, 'Webhook'); if (e.status === 'DELETED') throw notFound('Webhook'); return e; }
export async function newSecret(db: Uow, id: number) { await live(db, id); const secret = `whsec_${randomToken(24)}`; await db.update('WebhookEndpoints', id, { SecretEnc: encrypt(secret, aad(db.ctx.tenantId)) }); await db.audit('NEW_SECRET', 'WebhookEndpoints', id); return { secret }; }
export async function removeEndpoint(db: Uow, id: number) { const e = await live(db, id); await db.update('WebhookEndpoints', id, { Status: 'DELETED' }); await db.audit('DELETE', 'WebhookEndpoints', id, { before: { name: e.name, url: e.url } }); }
export async function ping(db: Uow, id: number) { const e = await live(db, id); await queue(db, [id], `evt_test_${randomToken(8)}`, 'test', { message: `Hello from ${e.name}` }); }
export async function redeliver(db: Uow, id: number) { const d = await db.get('WebhookDeliveries', id, 'Delivery'); await live(db, d.endpointId); await db.update('WebhookDeliveries', id, { Status: 'PENDING', Error: null }); await db.emit('webhook.deliver', { deliveryId: id, force: true }); }
