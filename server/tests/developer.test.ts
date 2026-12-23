import { createServer, type IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, client, healthy, onHand, platformClient, product, shop, uid, type Shop } from './kit';
import { drain } from '../src/jobs/registry';
import { outbound } from '../src/modules/integrations/outbound';
import { signature } from '../src/modules/developer/developer.service';
import '../src/jobs';

const got: { headers: IncomingMessage['headers']; body: string }[] = []; let answer = 200, url = '';
const server = createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => { got.push({ headers: q.headers, body: b }); r.statusCode = answer; r.end('ok'); }); });
beforeAll(async () => { outbound.allowPrivate = true; await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${(server.address() as any).port}/events`; });
afterAll(async () => { outbound.allowPrivate = false; await new Promise((r) => server.close(r)); });
const makeKey = async (s: Shop, scopes = ['products:read', 'orders:write', 'customers:write']) => (await s.api.post('/api-keys', { name: 'Web shop', storeId: s.storeId, scopes })) as { id: number; key: string };
const phone = () => `017${Math.floor(1e7 + Math.random() * 9e7)}`;
const settle = (s: Shop) => drain(s.tenantId).catch(() => 0);

describe('public API', () => {
  it('takes an order once per reference, at our prices, and reserves the stock', async () => {
    const s = await shop(), p = await product(s, { stock: '10', price: '250' }), { key } = await makeKey(s), web = client(key);
    const [item] = (await web.get('/ext/products')).items; expect(item).toMatchObject({ sku: p.sku, price: '250.0000', available: '10.0000' }); expect(JSON.stringify(item)).not.toMatch(/cost/i);
    const body = { externalRef: `WEB-${uid()}`, customer: { name: 'Nadia Islam', phone: phone() }, items: [{ sku: p.sku.toLowerCase(), quantity: '2' }], address: '12 Lake Road, Dhaka' };
    const all = await Promise.all(Array.from({ length: 6 }, () => web.raw('POST', '/ext/orders', body))), ok = all.filter((r) => r.status < 300);
    expect(new Set(ok.map((r) => r.data.id)).size).toBe(1); expect(ok.filter((r) => r.data.created)).toHaveLength(1);
    // Two requests in the same instant can both be new; the loser is told to retry, never given a second order.
    expect(all.filter((r) => r.status >= 300).every((r) => r.status === 409)).toBe(true);
    const o = await web.post('/ext/orders', body); expect(o).toMatchObject({ created: false, total: '500.0000', status: 'CONFIRMED', channel: 'API' });
    expect(await onHand(s, p.variantId, 'Reserved')).toBe(2);
    const second = await web.post('/ext/orders', { ...body, externalRef: `WEB-${uid()}` }); expect(second.customerId).toBe(o.customerId);
    expect((await web.get(`/ext/orders?externalRef=${body.externalRef}`)).id).toBe(o.id);
    expect((await web.post(`/ext/orders/${o.id}/cancel`)).status).toBe('CANCELLED'); expect(await onHand(s, p.variantId, 'Reserved')).toBe(2);
    expect(await web.raw('POST', '/ext/orders', { ...body, externalRef: 'X1', items: [{ sku: 'NOPE', quantity: '1' }] })).toMatchObject({ status: 422, code: 'UNKNOWN_SKU' });
    expect(await web.raw('POST', '/ext/orders', { ...body, externalRef: 'X2', payments: [{ method: 'CASH', amount: '5' }] })).toMatchObject({ status: 422, code: 'CASH_NOT_ALLOWED' });
    await healthy(s);
  });
  it('keeps a key inside its scopes, its store and its business', async () => {
    const s = await shop(), other = await shop(), p = await product(s, { stock: '5' }), a = await makeKey(s), read = client((await makeKey(s, ['products:read'])).key), foreign = client((await makeKey(other)).key), web = client(a.key);
    const o = await web.post('/ext/orders', { externalRef: 'A1', customer: { name: 'A B', phone: phone() }, items: [{ variantId: p.variantId, quantity: '1' }], fulfilment: 'PICKUP' });
    expect(await read.raw('GET', `/ext/orders/${o.id}`)).toMatchObject({ status: 403 });
    expect(await foreign.raw('GET', `/ext/orders/${o.id}`)).toMatchObject({ status: 404 });
    expect(await foreign.raw('POST', '/ext/orders', { externalRef: 'A1', customer: { name: 'A B', phone: phone() }, items: [{ variantId: p.variantId, quantity: '1' }], fulfilment: 'PICKUP' })).toMatchObject({ status: 404 });
    for (const [m, u] of [['GET', '/customers'], ['GET', '/orders'], ['GET', '/api-keys'], ['POST', '/orders']]) expect((await web.raw(m, u)).status).toBe(401);
    expect((await call('GET', '/ext/products', { token: s.token })).status).toBe(401);
    const { id } = await s.api.post('/stores', { legalEntityId: s.entityId, code: 'M2', name: 'Second', timezone: 'Asia/Dhaka' });
    const b = client((await s.api.post('/api-keys', { name: 'Two', storeId: id, scopes: ['orders:write'] })).key); expect(await b.raw('GET', `/ext/orders/${o.id}`)).toMatchObject({ status: 404 });
    expect(JSON.stringify(await s.api.get('/api-keys'))).not.toContain(a.key);
    await s.api.del(`/api-keys/${a.id}`); expect(await web.raw('GET', '/ext/products')).toMatchObject({ status: 401, code: 'BAD_API_KEY' });
  });
  it('stops when the plan does not include it', async () => {
    const s = await shop('BD', { planCode: 'GROWTH' });
    expect(await s.api.raw('POST', '/api-keys', { name: 'x', storeId: s.storeId, scopes: ['products:read'] })).toMatchObject({ status: 403, code: 'PLAN_LIMIT' });
    expect(await s.api.raw('POST', '/webhook-endpoints', { name: 'x', url, topics: ['order.created'] })).toMatchObject({ status: 403, code: 'PLAN_LIMIT' });
  });
});
describe('outgoing webhooks', () => {
  it('sends each event once, signed, and only to those who asked for it', async () => {
    got.length = 0; answer = 200; const s = await shop(), p = await product(s, { stock: '5' }), web = client((await makeKey(s)).key);
    const { id, secret } = await s.api.post('/webhook-endpoints', { name: 'Shop', url, topics: ['order.created'] }); await s.api.post('/webhook-endpoints', { name: 'Other', url, topics: ['sale.completed'] });
    const o = await web.post('/ext/orders', { externalRef: 'W1', customer: { name: 'A B', phone: phone() }, items: [{ variantId: p.variantId, quantity: '1' }], fulfilment: 'PICKUP' }); await settle(s);
    expect(got).toHaveLength(1); const [x] = got, sent = JSON.parse(x.body); expect(sent).toMatchObject({ type: 'order.created', data: { id: o.id, externalRef: 'W1', total: '100.0000' } });
    const h = String(x.headers['x-retailflow-signature']), at = Number(/t=(\d+)/.exec(h)![1]); expect(h).toBe(signature(secret, at, x.body));
    expect(await s.api.get('/webhook-deliveries')).toMatchObject([{ endpointId: id, status: 'DELIVERED', attempts: 1, httpStatus: 200 }]);
    await s.api.post(`/webhook-endpoints/${id}/test`); await settle(s); expect(JSON.parse(got[1].body).type).toBe('test');
    expect(JSON.stringify(await s.api.get('/webhook-endpoints'))).not.toContain(secret);
  });
  it('keeps a failed delivery for another try, and pauses an address that never answers', async () => {
    got.length = 0; answer = 500; const s = await shop(); const { id } = await s.api.post('/webhook-endpoints', { name: 'Down', url, topics: ['customer.created'] });
    await s.api.post('/customers', { name: 'Rafi Ahmed', phone: phone() }); await settle(s);
    const [d] = await s.api.get('/webhook-deliveries'); expect(d).toMatchObject({ status: 'PENDING', httpStatus: 500, error: 'The address answered 500' });
    answer = 200; await s.api.post(`/webhook-deliveries/${d.id}/retry`); await settle(s); expect((await s.api.get(`/webhook-deliveries/${d.id}`)).status).toBe('DELIVERED'); expect(new Set(got.map((g) => JSON.parse(g.body).id)).size).toBe(1);
    answer = 500; for (let n = 0; n < 15; n++) { await s.api.post(`/webhook-endpoints/${id}/test`); await settle(s); }
    expect((await s.api.get('/webhook-endpoints'))[0]).toMatchObject({ status: 'PAUSED' }); await settle(s); expect((await s.api.get('/notifications')).some((n: any) => /paused/.test(n.title))).toBe(true);
  });
  it('refuses addresses inside our own network', async () => {
    const s = await shop(); outbound.allowPrivate = false;
    try { for (const u of ['http://example.com/x', 'https://127.0.0.1/x', 'https://10.0.0.8/x', 'https://localhost/x', 'https://[::1]/x', 'https://169.254.169.254/latest', 'https://u:p@example.com/']) expect(await s.api.raw('POST', '/webhook-endpoints', { name: 'x', url: u, topics: ['order.created'] })).toMatchObject({ status: 422, code: 'BAD_URL' }); } finally { outbound.allowPrivate = true; }
  });
});
describe('super admin', () => {
  it('suspends a business at once, changes its plan, and hides nothing from the log', async () => {
    const root = await platformClient(), s = await shop('BD', { planCode: 'STARTER' });
    expect(await s.api.raw('POST', '/stores', { legalEntityId: s.entityId, code: 'M2', name: 'Second', timezone: 'Asia/Dhaka' })).toMatchObject({ status: 422, code: 'PLAN_LIMIT' });
    await root.put(`/platform/tenants/${s.tenantId}/subscription`, { planCode: 'ENTERPRISE', status: 'ACTIVE' }); await s.api.post('/stores', { legalEntityId: s.entityId, code: 'M2', name: 'Second', timezone: 'Asia/Dhaka' });
    await root.post(`/platform/tenants/${s.tenantId}/status`, { status: 'SUSPENDED' }); expect(await s.api.raw('GET', '/stores')).toMatchObject({ status: 403, code: 'TENANT_SUSPENDED' });
    await root.post(`/platform/tenants/${s.tenantId}/status`, { status: 'ACTIVE' }); expect((await s.api.raw('GET', '/stores')).status).toBe(200);
    expect((await s.api.get('/audit-logs?limit=50')).map((a: any) => a.action)).toEqual(expect.arrayContaining(['TENANT_STATUS', 'SUBSCRIPTION_CHANGED']));
    expect((await call('GET', '/platform/tenants', { token: s.token })).status).toBe(401);
  });
});
