import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import '../src/jobs';
import { drain, runSchedule } from '../src/jobs/registry';
import { systemOutbox } from '../src/jobs/mailer';
import { lookUpDomain, verifyDomain } from '../src/modules/shop/admin.service';
import { checkModel } from '../src/modules/shop/media';
import { distance } from '../src/modules/shop/search';
import { flushHits, zoneFor } from '../src/modules/shop/shop.service';
import { account, base, call, healthy, key, onHand, product, shop, uid, type Res, type Shop } from './kit';

const idem = () => ({ 'idempotency-key': key() });
/** A browser at the address of an online shop. */
const visitor = (slug: string, token?: string) => (m: string, p: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res> => call(m, `/shop${p}`, { body, headers: { 'x-shop-host': `${slug}.localhost`, ...(token ? { 'x-shopper': token } : {}), ...extra } });
type Web = ReturnType<typeof visitor>;
const ok = (r: Res) => { if (r.status >= 400) throw new Error(`${r.status} ${r.code} ${r.body?.message} ${JSON.stringify(r.body?.error?.details ?? '')}`); return r.data; };
interface Open { s: Shop; slug: string; shopId: number; web: Web; save: (o: any) => Promise<any> }
async function openShop(country = 'BD', settings: any = {}, zones: any[] = [{ name: 'Dhaka', areas: ['Dhaka', '12'], price: '60', freeAbove: '5000', daysMin: 1, daysMax: 2, cashOnDelivery: true }, { name: 'Everywhere else', areas: [], price: '120', daysMin: 3, daysMax: 5, cashOnDelivery: false }]): Promise<Open> {
  const s = await shop(country), slug = `s-${uid()}`, { id } = await s.api.post('/online/shops', { legalEntityId: s.entityId, storeId: s.storeId, slug, name: 'Test Shop' });
  await s.api.put(`/online/shops/${id}/zones`, { zones });
  const save = async (o: any) => { const d = await s.api.get(`/online/shops/${id}`); return s.api.patch(`/online/shops/${id}`, { ...o, ...(o.settings ? { settings: { ...d.settings, ...o.settings } } : {}) }); };
  await save({ settings: { cod: true, pickup: true, manual: country === 'BD' ? [{ code: 'BKASH', instructions: 'Send to 01700000000' }] : [], ...settings }, pickupStores: [s.storeId] });
  return { s, slug, shopId: id, web: visitor(slug), save };
}
const publish = async (o: Open, p: { productId: number }) => { await o.s.api.post('/online/products/publish', { productIds: [p.productId], online: true }); const d = await o.s.api.get(`/online/shops/${o.shopId}`); if (d.status !== 'OPEN') await o.save({ status: 'OPEN' }); };
const person = () => ({ name: 'Nadia Karim', phone: `017${String(Math.random()).slice(2, 10)}`, email: `n-${uid()}@example.test` });
const home = { line: 'House 4, Road 11', city: 'Dhaka', postalCode: '1212' };
async function order(web: Web, items: any[], o: any = {}) {
  const b = { items, fulfilment: 'DELIVERY', address: home, ...o }, q = ok(await web('POST', '/quote', { items: b.items, fulfilment: b.fulfilment, storeId: b.storeId, address: b.address, coupons: b.coupons }));
  return web('POST', '/orders', { ref: randomUUID(), ...person(), pay: { type: 'COD' }, total: q.total, ...b });
}
const signIn = async (o: Open, contact: string) => { ok(await o.web('POST', '/session/code', { contact })); await drain(o.s.tenantId); const code = /^(\d{6}) /.exec(systemOutbox.findLast((m) => m.to === contact)!.text)![1]; const r = ok(await o.web('POST', '/session', { contact, code })); return { ...r, web: visitor(o.slug, r.token) }; };

describe('finding things', () => {
  let o: Open, ids: Record<string, number> = {};
  beforeAll(async () => {
    o = await openShop(); const { api } = o.s, living = (await api.post('/categories', { name: 'Home textiles' })).id, cushions = (await api.post('/categories', { name: 'Cushions', parentId: living })).id, wear = (await api.post('/categories', { name: 'Clothing' })).id, brand = (await api.post('/brands', { name: 'Aarong Loom' })).id;
    const add = async (name: string, categoryId: number, x: any) => { const p = await api.post('/products', { title: name, categoryId, allowLowMargin: true, ...x }), full = await api.get(`/products/${p.id}`); ids[name] = p.id; await api.post('/stock/adjustments', { warehouseId: o.s.warehouseId, type: 'OPENING', note: 'Opening', lines: full.variants.map((v: any) => ({ variantId: v.id, quantity: x.stock ?? '9', unitCost: '40' })) }).catch(() => {}); return full; };
    await add('Handloom Cushion Cover', cushions, { brandId: brand, options: [{ name: 'Colour', values: ['Red', 'Blue'] }], variants: [{ sku: 'CUS-RED', barcode: '8901234567890', optionValues: ['Red'], price: '450' }, { sku: 'CUS-BLU', optionValues: ['Blue'], price: '500' }] });
    await add('Festive Panjabi', wear, { options: [{ name: 'Colour', values: ['Red', 'White'] }, { name: 'Size', values: ['M', 'L'] }], variants: [{ sku: 'PAN-RM', optionValues: ['Red', 'M'], price: '2400' }, { sku: 'PAN-WL', optionValues: ['White', 'L'], price: '2600' }] });
    await add('Secret Prototype', wear, { variants: [{ sku: 'SECRET-1', price: '9999' }] });
    await api.post('/online/products/publish', { productIds: [ids['Handloom Cushion Cover'], ids['Festive Panjabi']], online: true }); await o.save({ status: 'OPEN' });
  });
  it('forgives spelling, knows codes, and never shows what is not published', async () => {
    const find = async (q: string) => ok(await o.web('GET', `/products?q=${encodeURIComponent(q)}`)).items.map((i: any) => i.title);
    expect(await find('cushon')).toEqual(['Handloom Cushion Cover']); expect(await find('panjbi')).toEqual(['Festive Panjabi']); expect(await find('cushions')).toEqual(['Handloom Cushion Cover']); expect(await find('hand cus')).toEqual(['Handloom Cushion Cover']);
    expect(await find('8901234567890')).toEqual(['Handloom Cushion Cover']); expect(await find('pan-wl')).toEqual(['Festive Panjabi']); expect(await find('aarong')).toEqual(['Handloom Cushion Cover']);
    expect(await find('secret prototype')).toEqual([]); expect((await o.web('GET', '/products/secret-prototype')).status).toBe(404); expect(distance('kurat', 'kurta', 1)).toBe(1);
    const s = ok(await o.web('GET', '/suggest?q=cush')); expect(s.products[0].title).toBe('Handloom Cushion Cover'); expect(s.categories[0].slug).toBe('cushions');
  });
  it('filters by one variant that has everything asked for, and counts each choice', async () => {
    const q = async (p: string) => ok(await o.web('GET', `/products?${p}`)); expect((await q('o=Colour:Red&o=Size:M')).total).toBe(1); expect((await q('o=Colour:Red&o=Size:L')).total).toBe(0); expect((await q('o=Colour:Red')).total).toBe(2);
    const r = await q('category=home-textiles'); expect(r.total).toBe(1); expect(r.category.scene).toBe('HOME'); expect(r.category.children[0].slug).toBe('cushions'); expect((await q('min=1000')).total).toBe(1); expect((await q('sort=price')).items[0].price).toBe(450);
    expect((await q('')).facets.options.find((x: any) => x.name === 'Colour').values).toEqual(expect.arrayContaining([{ value: 'Red', n: 2 }])); expect((await o.web('GET', '/products?category=nothing')).status).toBe(404);
  });
  it('never gives away costs, suppliers, exact stock or other private fields', async () => {
    const pages = ['/info', '/products', '/products/handloom-cushion-cover', '/suggest?q=panjabi', '/sitemap', `/cards?ids=${ids['Festive Panjabi']},${ids['Secret Prototype']}`], bad = /cost|margin|supplier|onhand|reserved|available|tenant|rowver|createdby|hash|secret|warehouse|avgcost|hscode|config|free"/i;
    const keys = (v: any, at = ''): string[] => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [`${at}.${k}`, ...keys(x, `${at}.${k}`)]) : []);
    for (const p of pages) { const r = ok(await o.web('GET', p)); expect(keys(r).filter((k) => bad.test(k.split('.').at(-1)!)), p).toEqual([]); expect(JSON.stringify(r)).not.toContain('Secret Prototype'); }
    const d = ok(await o.web('GET', '/products/handloom-cushion-cover')); expect(d.variants[0].stock).toEqual({ state: 'IN' }); expect(d.trail.map((t: any) => t.slug)).toEqual(['home-textiles', 'cushions']);
  });
  it('is found by its address only', async () => {
    const at = (h: string) => call('GET', '/shop/info', { headers: { 'x-shop-host': h } }); expect((await at('nobody.localhost')).code).toBe('NO_SHOP'); expect((await at(`${o.slug}.localhost:3000`)).status).toBe(200); expect((await at(`${o.slug}.evil.test`)).code).toBe('NO_SHOP');
    await o.save({ status: 'CLOSED' }); expect((await o.web('GET', '/info')).code).toBe('SHOP_CLOSED'); const url = new URL((await o.s.api.get(`/online/shops/${o.shopId}`)).previewUrl), preview = { 'x-shop-preview': url.searchParams.get('preview')! };
    expect((await o.web('GET', '/info', undefined, preview)).status).toBe(200); expect((await o.web('POST', '/quote', { items: [] }, preview)).code).toBe('SHOP_CLOSED'); await o.save({ status: 'OPEN' });
    const d = await o.s.api.post(`/online/shops/${o.shopId}/domains`, { host: `shop-${uid()}.example.com` }), dom = d.domains[0]; expect((await at(dom.host)).code).toBe('NO_SHOP'); expect(await lookUpDomain({ ...o.s.ctx }, dom.id, async () => [['wrong']])).toBe(false);
    const found = await lookUpDomain({ ...o.s.ctx }, dom.id, async () => [[dom.record.value.slice(0, 9), dom.record.value.slice(9)]]); expect(found).toBe(true); await o.s.db((db) => verifyDomain(db, dom.id, found)); expect((await at(dom.host)).status).toBe(200);
  });
});

describe('buying', () => {
  it('till and web compete for ten units and sell exactly ten', async () => {
    const o = await openShop(), p = await product(o.s, { price: '100', stock: '10' }); await publish(o, p); await o.s.api.post('/shifts', { terminalId: o.s.terminalId, openingCash: '0' });
    const till = () => o.s.api.raw('POST', '/sales/checkout', { terminalId: o.s.terminalId, items: [{ variantId: p.variantId, quantity: '1' }], payments: [{ method: 'CASH', amount: '100' }] }, idem()), online = () => o.web('POST', '/orders', { ref: randomUUID(), ...person(), items: [{ variantId: p.variantId, quantity: 1 }], fulfilment: 'DELIVERY', address: home, pay: { type: 'COD' }, total: 160 });
    const r = await Promise.all(Array.from({ length: 24 }, (_, n) => (n % 2 ? till() : online()))), won = r.filter((x) => x.status < 300), lost = r.filter((x) => x.status >= 300);
    expect(won.length).toBe(10); expect(lost.every((x) => ['INSUFFICIENT_STOCK', 'SOLD_OUT'].includes(x.code!))).toBe(true); expect(await onHand(o.s, p.variantId) - await onHand(o.s, p.variantId, 'Reserved')).toBe(0);
    expect(lost.find((x) => x.code === 'SOLD_OUT')?.body.message ?? 'just bought').toMatch(/just bought/); await healthy(o.s);
  });
  it('charges delivery with tax, invoices it, and collects the cash at the door', async () => {
    const o = await openShop(), p = await product(o.s, { price: '1150', cost: '500', stock: '20' }); await publish(o, p); const me = person(), items = [{ variantId: p.variantId, quantity: 2 }];
    expect(JSON.stringify(await o.s.api.get('/pos/products'))).not.toContain('"CHARGE"'); // the delivery charge is for online orders, not for the till
    expect(ok(await o.web('POST', '/quote', { items }))).toMatchObject({ total: 2300, delivery: null, noDelivery: false }); const q = ok(await o.web('POST', '/quote', { items, fulfilment: 'DELIVERY', address: home })); expect(q).toMatchObject({ subtotal: 2300, total: 2360, delivery: { zone: 'Dhaka', price: 60, freeIn: 2700, cod: true } }); expect(ok(await o.web('POST', '/quote', { items: [{ variantId: p.variantId, quantity: 5 }], fulfilment: 'DELIVERY', address: home })).delivery.price).toBe(0);
    const body = { ref: randomUUID(), ...me, items, fulfilment: 'DELIVERY', address: home, pay: { type: 'COD' }, total: 2360, giftNote: 'With love' }, r = ok(await o.web('POST', '/orders', body)), again = ok(await o.web('POST', '/orders', body)); expect(again.token).toBe(r.token);
    expect((await o.web('POST', '/orders', { ...body, ref: randomUUID(), total: 1 })).code).toBe('TOTAL_CHANGED'); await drain(o.s.tenantId); expect(systemOutbox.findLast((m) => m.to === me.email)!.text).toContain(r.token);
    const [row] = await o.s.api.get('/orders'); expect(row).toMatchObject({ channel: 'ONLINE', number: r.number }); await o.s.db((db) => db.update('Orders', row.id, { HoldUntil: new Date(Date.now() - 1000) })); await runSchedule('orders.expire', o.s.tenantId); expect(ok(await o.web('GET', `/orders/${r.token}`)).status).toBe('CONFIRMED');
    await o.s.api.post(`/orders/${row.id}/actions`, { action: 'pack' }); await o.s.api.post(`/orders/${row.id}/actions`, { action: 'ship', courier: 'Pathao', trackingNo: 'PX1' }); await o.s.api.post(`/orders/${row.id}/actions`, { action: 'complete', payments: [{ method: 'BKASH', amount: '2360', reference: 'DOOR1' }] });
    const t = ok(await o.web('GET', `/orders/${r.token}`)); expect(t).toMatchObject({ status: 'COMPLETED', due: 0, trackingNo: 'PX1', giftNote: 'With love', charges: [{ title: 'Delivery', total: 60 }] }); expect(t.invoice).toBeTruthy(); expect(t.steps.map((x: any) => x.status)).toEqual(['CONFIRMED', 'PACKED', 'SHIPPED', 'COMPLETED']);
    expect(await account(o.s, 'SALES')).toBeCloseTo(-2360 / 1.15, 1); await healthy(o.s); expect((await o.web('GET', '/orders/aaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
  });
  it('counts a payment made by app only after staff find it, and never the same reference twice', async () => {
    const o = await openShop(), p = await product(o.s, { price: '100', stock: '9' }); await publish(o, p); const items = [{ variantId: p.variantId, quantity: 1 }], by = (reference: string) => ({ pay: { type: 'MANUAL', code: 'BKASH', reference } });
    const a = ok(await order(o.web, items, by('trx001'))); expect((await order(o.web, items, by('TRX001'))).code).toBe('REFERENCE_USED'); expect(ok(await o.web('GET', `/orders/${a.token}`))).toMatchObject({ paid: 0, claim: { label: 'bKash', reference: 'TRX001' }, canCancel: false });
    const id = (await o.s.api.get('/orders'))[0].id; await o.s.api.post(`/online/orders/${id}/claim`, { found: true }); expect(ok(await o.web('GET', `/orders/${a.token}`))).toMatchObject({ due: 0, claim: null }); expect((await order(o.web, items, by('TRX001'))).code).toBe('REFERENCE_USED');
    const b = ok(await order(o.web, items, by('TRX002'))), bid = (await o.s.api.get('/orders'))[0].id; await o.s.api.post(`/online/orders/${bid}/claim`, { found: false }); await o.s.db((db) => db.update('Orders', bid, { HoldUntil: new Date(Date.now() - 1000) })); await runSchedule('orders.expire', o.s.tenantId); expect(ok(await o.web('GET', `/orders/${b.token}`)).status).toBe('CANCELLED'); await healthy(o.s);
  });
  it('pays online, and lets a store hand the order over', async () => {
    const o = await openShop(), p = await product(o.s, { price: '100', stock: '9' }), g = (await o.s.api.put('/integrations', { provider: 'SIMULATOR_PAY' })).id; await o.save({ settings: { gateways: [g] } }); await publish(o, p);
    const items = [{ variantId: p.variantId, quantity: 1 }], r = ok(await order(o.web, items, { fulfilment: 'PICKUP', storeId: o.s.storeId, address: null, pay: { type: 'ONLINE', gatewayId: g } })); expect(r.pay.url).toContain(`/order/${r.token}`); expect((await o.web('GET', `/orders/${r.token}`)).data).toMatchObject({ canPay: true, online: [{ id: g }] }); expect(ok(await o.web('POST', `/orders/${r.token}/check`))).toMatchObject({ paid: 100, due: 0 });
    const row = (await o.s.api.get('/orders'))[0]; await o.s.api.post(`/orders/${row.id}/actions`, { action: 'complete' }); expect(ok(await o.web('GET', `/orders/${r.token}`)).status).toBe('COMPLETED'); await healthy(o.s);
  });
  it('limits what a stranger can do', async () => {
    const o = await openShop('BD', { maxUnpaid: 2 }), p = await product(o.s, { price: '100', stock: '50' }), hidden = await product(o.s, { price: '1', stock: '5' }); await publish(o, p); const items = [{ variantId: p.variantId, quantity: 1 }], me = person();
    expect((await o.web('POST', '/orders', { ref: randomUUID(), ...me, items: [{ variantId: p.variantId, quantity: 1, unitPrice: '1', discount: { type: 'PERCENT', value: '99' } }], fulfilment: 'DELIVERY', address: home, pay: { type: 'COD' }, total: 61 })).code).toBe('TOTAL_CHANGED'); expect((await o.web('POST', '/orders', { ref: randomUUID(), ...me, items: [{ variantId: hidden.variantId, quantity: 1 }], fulfilment: 'DELIVERY', address: home, pay: { type: 'COD' }, total: 61 })).code).toBe('GONE');
    expect((await order(o.web, items, { ...me, address: { ...home, city: 'Sylhet', postalCode: '3100' } })).code).toBe('NO_COD'); expect((await order(o.web, items, { ...me, points: 5 })).code).toBe('SIGN_IN'); expect((await order(o.web, items, { ...me, pay: { type: 'NONE' } })).code).toBe('CHOOSE_PAYMENT');
    ok(await order(o.web, items, me)); ok(await order(o.web, items, me)); expect((await order(o.web, items, me)).code).toBe('TOO_MANY_UNPAID');
    const c = (await o.s.api.get('/customers'))[0]; await o.s.api.patch(`/customers/${c.id}`, { status: 'BLOCKED' }); const no = await order(o.web, items, me); expect(no.code).toBe('CALL_US'); expect(no.body.message).not.toContain('Nadia');
    const code = `ONCE${uid()}`.toUpperCase(), k = await o.s.api.post('/coupons', { code, name: 'First order', type: 'PERCENT', value: '10', usageCap: 1, startsAt: new Date(Date.now() - 1000).toISOString() }); for (const action of ['submit', 'approve']) await o.s.api.post(`/coupons/${k.id}/actions`, { action }).catch(() => {});
    const tries = await Promise.all([1, 2, 3].map(() => order(o.web, items, { coupons: [code] }))); expect(tries.filter((x) => x.status === 201).length).toBe(1); expect(tries.filter((x) => x.code === 'COUPON_REJECTED').length).toBe(2);
  });
  it('keeps every shop to its own goods, payments, stores and orders', async () => {
    const a = await openShop(), b = await openShop(), pa = await product(a.s, { price: '100', stock: '9' }), pb = await product(b.s, { price: '100', stock: '9' }); await publish(a, pa); await publish(b, pb); const mine = [{ variantId: pa.variantId, quantity: 1 }], theirs = [{ variantId: pb.variantId, quantity: 1 }], g = (await b.s.api.put('/integrations', { provider: 'SIMULATOR_PAY' })).id; await b.save({ settings: { gateways: [g] } });
    expect(ok(await a.web('POST', '/quote', { items: theirs }))).toMatchObject({ lines: [], gone: [pb.variantId] }); expect((await a.web('POST', '/orders', { ref: randomUUID(), ...person(), items: theirs, fulfilment: 'DELIVERY', address: home, pay: { type: 'COD' }, total: 160 })).code).toBe('GONE'); expect((await order(a.web, mine, { pay: { type: 'ONLINE', gatewayId: g } })).code).toBe('CHOOSE_PAYMENT');
    expect((await a.web('POST', '/quote', { items: mine, fulfilment: 'PICKUP', storeId: b.s.storeId })).code).toBe('CHOOSE_STORE'); const o = ok(await order(b.web, theirs)); for (const [m, p] of [['GET', ''], ['POST', '/cancel'], ['POST', '/check']]) expect((await a.web(m, `/orders/${o.token}${p}`)).status).toBe(404); expect(ok(await a.web('GET', `/cards?ids=${pb.productId}`))).toEqual([]);
    const me = await signIn(a, `x-${uid()}@example.test`); expect((await me.web('PUT', `/me/wishlist/${pb.productId}`)).status).toBe(404); expect((await a.s.api.raw('PATCH', `/online/shops/${a.shopId}`, { settings: { ...(await a.s.api.get(`/online/shops/${a.shopId}`)).settings, gateways: [g] } })).data.settings.gateways).toEqual([]);
  });
  it('sells in Nepal and the United States with their own tax', async () => {
    const np = await openShop('NP'), a = await product(np.s, { price: '1130', stock: '3' }); await publish(np, a); expect(ok(await np.web('POST', '/quote', { items: [{ variantId: a.variantId, quantity: 1 }], fulfilment: 'DELIVERY', address: { city: 'Kathmandu' } }))).toMatchObject({ subtotal: 1130, total: 1250 });
    const us = await openShop('US', {}, [{ name: 'New York City', areas: ['New York', '100'], price: '8', daysMin: 2, daysMax: 4, cashOnDelivery: true, jurisdictions: ['NY', 'NY-NYC', 'NY-MCTD'] }]), b = await product(us.s, { price: '200', stock: '3' }); await publish(us, b);
    const q = ok(await us.web('POST', '/quote', { items: [{ variantId: b.variantId, quantity: 1 }], fulfilment: 'DELIVERY', address: { city: 'New York', postalCode: '10012' } })); expect(q.tax).toBeCloseTo(208 * 0.08875, 1); expect(q.total).toBeCloseTo(208 + q.tax, 2); expect(ok(await us.web('POST', '/quote', { items: [{ variantId: b.variantId, quantity: 1 }], fulfilment: 'DELIVERY', address: { city: 'Boston' } })).noDelivery).toBe(true);
    const r = ok(await order(us.web, [{ variantId: b.variantId, quantity: 1 }], { address: { line: '1 Prince St', city: 'New York', postalCode: '10012' }, phone: '2125550100' })), row = (await us.s.api.get('/orders'))[0]; await us.s.api.post(`/orders/${row.id}/actions`, { action: 'ship' }); const t = ok(await us.web('GET', `/orders/${r.token}`)); expect(t.total).toBe(q.total); expect(t.invoice).toBeTruthy(); await healthy(us.s);
  });
});

describe('being a customer', () => {
  it('signs in with a code, sees the same points as in the shop, and spends them once', async () => {
    const o = await openShop(), p = await product(o.s, { price: '1150', stock: '30' }); await publish(o, p); await o.s.api.put('/loyalty/programs', { legalEntityId: o.s.entityId, name: 'Rewards', spendPerPoint: '10', pointValue: '1' }); const mail = `m-${uid()}@example.test`, c = await o.s.api.post('/customers', { name: 'Mina Das', phone: `018${String(Date.now()).slice(-8)}`, email: mail });
    await o.s.api.post('/shifts', { terminalId: o.s.terminalId, openingCash: '0' }); await o.s.api.post('/sales/checkout', { terminalId: o.s.terminalId, customerId: c.id, items: [{ variantId: p.variantId, quantity: '2' }], payments: [{ method: 'CASH', amount: '2300' }] }, idem());
    ok(await o.web('POST', '/session/code', { contact: mail })); for (let n = 0; n < 5; n++) expect((await o.web('POST', '/session', { contact: mail, code: '000000' })).code).toBe('WRONG_CODE'); await drain(o.s.tenantId); const real = /^(\d{6}) /.exec(systemOutbox.findLast((m) => m.to === mail)!.text)![1]; expect((await o.web('POST', '/session', { contact: mail, code: real })).code).toBe('WRONG_CODE');
    const me = await signIn(o, mail); expect(me.isNew).toBe(false); const a = ok(await me.web('GET', '/me')); expect(a).toMatchObject({ name: 'Mina Das', points: { balance: 200, worth: 200 } }); const strange = await openShop(); await publish(strange, await product(strange.s, { price: '1' })); expect((await visitor(strange.slug, me.token)('GET', '/me')).status).toBe(401);
    const items = [{ variantId: p.variantId, quantity: 1 }], one = ok(await order(me.web, items, { points: 150, phone: '01800000001' })); expect((await order(me.web, items, { points: 100, phone: '01800000001' })).code).toBe('NOT_ENOUGH_POINTS'); expect(ok(await me.web('GET', '/me')).points.balance).toBe(50);
    expect(ok(await o.web('POST', `/orders/${one.token}/cancel`)).status).toBe('CANCELLED'); expect(ok(await me.web('GET', '/me')).points.balance).toBe(200); await healthy(o.s);
    const two = ok(await order(me.web, items, { points: 200, phone: '01800000001' })), row = (await o.s.api.get('/orders'))[0]; await o.s.api.post(`/orders/${row.id}/actions`, { action: 'ship' }); expect(ok(await o.web('GET', `/orders/${two.token}`)).due).toBe(1010);
    const got = ok(await me.web('GET', '/me')); expect(got.points.balance).toBe(Math.floor((1210 / 1.15) * (1 - 200 / 1210) / 10)); expect(got.addresses[0].line).toBe(home.line); expect(got.orders).toHaveLength(2); const liability = (await o.s.api.get('/loyalty/programs'))[0].liability; expect(await account(o.s, 'LOYALTY')).toBeCloseTo(-Number(liability), 4); await healthy(o.s);
    expect((await o.s.api.get(`/customers/${c.id}/loyalty`)).accounts[0].points).toBe(got.points.balance);
  });
  it('reviews only what was bought, after staff agree; keeps wishes and one reminder', async () => {
    const o = await openShop(), p = await product(o.s, { title: 'Clay Mug', price: '100', stock: '9' }), other = await product(o.s, { price: '100', stock: '9' }); await publish(o, p); await publish(o, other); const mail = `r-${uid()}@example.test`, me = await signIn(o, mail);
    expect(me.isNew).toBe(true); expect((await me.web('POST', `/me/reviews/${p.productId}`, { rating: 5 })).code).toBe('NOT_BOUGHT'); expect(ok(await me.web('PUT', `/me/wishlist/${other.productId}`))).toEqual([other.productId]);
    await order(me.web, [{ variantId: p.variantId, quantity: 1 }], { email: mail }); await o.s.api.post(`/orders/${(await o.s.api.get('/orders'))[0].id}/actions`, { action: 'ship' }); expect(ok(await me.web('POST', `/me/reviews/${p.productId}`, { rating: 4, body: 'Lovely glaze' })).status).toBe('PENDING'); expect((await me.web('POST', `/me/reviews/${p.productId}`, { rating: 1 })).code).toBe('REVIEWED');
    const page = async () => ok(await o.web('GET', '/products/clay-mug')); expect((await page()).reviews).toEqual([]); const [r] = await o.s.api.get('/online/reviews?status=PENDING'); await o.s.api.post(`/online/reviews/${r.id}`, { status: 'PUBLISHED', reply: 'Thank you' }); expect((await page()).reviews[0]).toMatchObject({ rating: 4, reply: 'Thank you' }); expect((await page()).rating).toEqual({ n: 1, average: 4 });
    const cart = randomUUID(), left = `l-${uid()}@example.test`; ok(await o.web('PUT', `/cart/${cart}`, { items: [{ variantId: other.variantId, quantity: 2 }], email: left, remindOk: true })); expect(ok(await o.web('GET', `/cart/${cart}`)).items).toHaveLength(1); await o.s.db((db) => db.exec(`UPDATE dbo.Carts SET UpdatedAt = DATEADD(HOUR, -4, SYSUTCDATETIME()) WHERE TenantId = @tid`)); await runSchedule('shop.reminders', o.s.tenantId); await runSchedule('shop.reminders', o.s.tenantId); expect(systemOutbox.filter((m) => m.to === left)).toHaveLength(1);
    ok(await o.web('POST', '/hits', { kind: 'VISIT' })); ok(await o.web('GET', '/products?q=unicorn')); await flushHits(); const day = new Date().toISOString().slice(0, 10), rep = await o.s.api.get(`/online/shops/${o.shopId}/report?from=${day}&to=${day}`); expect(rep.totals).toMatchObject({ visits: 1, orders: 1 }); expect(rep.notFound[0].label).toBe('unicorn');
  });
});

describe('back office', () => {
  it('opens only when customers can really buy, and keeps addresses unique', async () => {
    const s = await shop('BD'), slug = `n-${uid()}`, { id } = await s.api.post('/online/shops', { legalEntityId: s.entityId, storeId: s.storeId, slug, name: 'New' }); const no = await s.api.raw('PATCH', `/online/shops/${id}`, { status: 'OPEN' }); expect(no.code).toBe('NOT_READY');
    const other = await shop('BD'); expect((await other.api.raw('POST', '/online/shops', { legalEntityId: other.entityId, storeId: other.storeId, slug, name: 'Copy' })).code).toBe('SLUG_TAKEN'); expect((await other.api.raw('POST', '/online/shops', { legalEntityId: other.entityId, storeId: other.storeId, slug: 'admin', name: 'Copy' })).status).toBe(400); expect((await (await s.staff('Cashier')).raw('GET', '/online/shops')).status).toBe(403);
    expect(zoneFor([{ areas: ['12'], n: 1 }, { areas: ['Dhaka'], n: 2 }, { areas: [], n: 3 }], { city: 'DHAKA ', postalCode: '3100' })!.n).toBe(2); expect(zoneFor([{ areas: ['12'] }], { city: 'x', postalCode: '3100' })).toBeNull();
  });
  it('serves published pictures in fixed sizes without camera notes, and refuses bad models', async () => {
    const o = await openShop(), p = await product(o.s, { price: '10', stock: '1' }), photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#c56001' } }).withExif({ IFD0: { Copyright: 'PRIVATE-PLACE' } }).jpeg().toBuffer();
    const send = async (data: Buffer, name: string) => { const f = new FormData(); f.set('file', new Blob([new Uint8Array(data)]), name); const r = await fetch(`${base}/online/files`, { method: 'POST', headers: { authorization: `Bearer ${o.s.token}` }, body: f }); return { status: r.status, body: await r.json() as any }; };
    const up = await send(photo, 'a.jpg'); expect(up.status).toBe(201); await o.s.api.patch(`/online/products/${p.productId}`, { media: [{ fileId: up.body.data.id, alt: 'Front' }] }); const url = (await o.s.api.get(`/online/products/${p.productId}`)).media[0].url.replace('{w}', '320'), get = (u: string) => fetch(base + u);
    expect((await get(url)).status).toBe(404); await publish(o, p); const r = await get(url), b = Buffer.from(await r.arrayBuffer()), m = await sharp(b).metadata(); expect(r.headers.get('cache-control')).toContain('immutable'); expect([m.format, m.width]).toEqual(['webp', 320]); expect(b.includes('PRIVATE-PLACE')).toBe(false); expect((await get(url.replace('320', '321'))).status).toBe(404); expect((await get(url.replace(/-[0-9a-f]{16}/, '-0000000000000000'))).status).toBe(404);
    const glb = (j: any) => { let t = Buffer.from(JSON.stringify(j)); t = Buffer.concat([t, Buffer.alloc((4 - (t.length % 4)) % 4, 32)]); const h = Buffer.alloc(20); h.write('glTF'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + t.length, 8); h.writeUInt32LE(t.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, t]); }, fine = { asset: { version: '2.0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ count: 3 }] };
    expect(() => checkModel(glb(fine))).not.toThrow(); expect(() => checkModel(glb({ ...fine, images: [{ uri: 'https://evil.test/x.png' }] }))).toThrow(/one file/); expect((await send(Buffer.from('glTF-not-really-a-model-at-all'), 'x.glb')).status).toBe(400); expect((await send(Buffer.from('<svg/>'), 'x.svg')).status).toBe(400);
    const model = await send(glb(fine), 'm.glb'); expect(model.status).toBe(201); await o.s.api.patch(`/online/products/${p.productId}`, { modelFileId: model.body.data.id }); const d = ok(await o.web('GET', `/products/${(await o.s.api.get(`/online/products/${p.productId}`)).slug}`)); expect((await get(d.model)).headers.get('content-type')).toContain('model/gltf-binary');
  });
});
