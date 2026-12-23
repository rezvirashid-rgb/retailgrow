/** Demo business trading in three countries: `npm run seed`. Uses the public API for setup, so it also exercises it. */
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { addDays, businessDate } from '@rf/shared';
import { createApp } from '../app';
import { closePools } from '../config/db';
import { isProd } from '../config/env';
import { closeRedis } from '../config/redis';
import '../jobs';
import { drain, runSchedule } from '../jobs/registry';
import { platformCtx } from '../middleware/auth';
import { provision } from '../modules/platform/platform.service';
import { seedOnlineShops } from './demo-shop';
import { upsertAdmin } from '../modules/platform/platform.repo';
import { price } from '../modules/sales/pricing.service';
import { createReturn } from '../modules/sales/returns.service';
import { saleLines } from '../modules/sales/sales.repo';
import { createSale } from '../modules/sales/sales.service';
import { systemCtx } from '../shared/context';
import { hashPassword } from '../shared/crypto';
import { withPlatform, withTenant } from '../shared/uow';

if (isProd && process.env.SEED_DEMO !== 'true') { console.error('Refusing to add demo data in production. Set SEED_DEMO=true to override.'); process.exit(1); }
const PASSWORD = process.env.SEED_PASSWORD ?? 'Demo-pass-2026', DAYS = Number(process.env.SEED_DAYS ?? 60);
/** Repeatable randomness, so every run gives the same shop. */
let tick = 0; const rnd = () => createHash('sha256').update(`rf-${tick++}`).digest().readUInt32BE(0) / 2 ** 32;
const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)], int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));

const CATALOG: [string, [string, number, string[]?][]][] = [
  ['Home textiles', [['Nakshi Cushion Cover', 850, ['Indigo', 'Rust', 'Ivory']], ['Handloom Throw', 2400], ['Block Print Bedsheet', 3200, ['Queen', 'King']], ['Cotton Table Runner', 690], ['Jute Floor Rug', 4500]]],
  ['Apparel', [['Linen Panjabi', 2650, ['S', 'M', 'L', 'XL']], ['Cotton Kurta', 1890, ['S', 'M', 'L']], ['Pashmina Shawl', 5200], ['Everyday Tee', 590, ['S', 'M', 'L']]]],
  ['Kitchen & dining', [['Terracotta Mug', 320], ['Brass Serving Bowl', 1750], ['Bamboo Tray', 780], ['Stoneware Dinner Set', 6900], ['Olive Wood Spoon', 260]]],
  ['Decor', [['Clay Table Lamp', 2900], ['Woven Wall Basket', 1150], ['Scented Soy Candle', 540], ['Dhaka Skyline Print', 980]]],
  ['Gifts & stationery', [['Handmade Journal', 420], ['Leather Card Holder', 890], ['Gift Hamper', 3500], ['Wooden Pen', 180]]],
];
const PEOPLE: Record<string, [string, string][]> = {
  BD: [['Nusrat Jahan', '01711000101'], ['Tanvir Ahmed', '01711000102'], ['Farhana Akter', '01811000103'], ['Imran Hossain', '01911000104'], ['Sadia Rahman', '01611000105'], ['Rakib Hasan', '01711000106'], ['Mithila Das', '01811000107'], ['Arif Chowdhury', '01911000108']],
  NP: [['Asmita Gurung', '9801000201'], ['Bibek Shrestha', '9801000202'], ['Prakriti Thapa', '9841000203'], ['Suman Karki', '9851000204'], ['Ritika Maharjan', '9861000205']],
  US: [['Emily Carter', '2125550101'], ['Marcus Lee', '2125550102'], ['Priya Nair', '6465550103'], ['Daniel Ortiz', '7185550104'], ['Hannah Kim', '9175550105']],
};
const SITES = [
  { cc: 'BD', entity: 'Nokshi Living Ltd', code: 'NLBD', tax: '000123456-0101', store: 'DHK', name: 'Gulshan Flagship', tz: 'Asia/Dhaka', address: '45 Gulshan Avenue, Dhaka 1212', fx: 1, step: 10, perDay: 16, tenders: ['CASH', 'CASH', 'CARD', 'BKASH', 'BKASH', 'NAGAD'] },
  { cc: 'NP', entity: 'Nokshi Nepal Pvt Ltd', code: 'NLNP', tax: '301234567', store: 'KTM', name: 'Durbar Marg', tz: 'Asia/Kathmandu', address: 'Durbar Marg, Kathmandu 44600', fx: 1.15, step: 5, perDay: 8, tenders: ['CASH', 'CASH', 'CARD', 'ESEWA', 'KHALTI'] },
  { cc: 'US', entity: 'Nokshi Living Inc', code: 'NLUS', tax: 'NY-1234567', store: 'NYC', name: 'SoHo Studio', tz: 'America/New_York', address: '112 Spring Street, New York, NY 10012', fx: 1 / 62, step: 1, perDay: 6, tenders: ['CARD', 'CARD', 'CASH'], jurisdictions: ['NY', 'NY-NYC', 'NY-MCTD'] },
];

const server = createApp().listen(0); await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), j: any = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j.message ?? ''} ${JSON.stringify(j.error ?? '')}`);
  return j.data;
};
const root = platformCtx(null, 'Seed', 'seed', null), [first] = SITES;
await withPlatform(root, async (db) => upsertAdmin(db, 'admin@demo.test', 'Platform admin', await hashPassword(PASSWORD)));
const t = await provision(root, { code: 'nokshi', name: 'Nokshi Living', planCode: 'ENTERPRISE', admin: { name: 'Maya Rahman', email: 'owner@demo.test', password: PASSWORD },
  entity: { code: first.code, name: first.entity, countryCode: first.cc, taxRegNo: first.tax, address: first.address }, store: { code: first.store, name: first.name, timezone: first.tz, address: first.address } });
const token = (await send('POST', '/auth/login', { email: 'owner@demo.test', password: PASSWORD })).accessToken;
const api = (storeId?: number) => { const h: Record<string, string> = { authorization: `Bearer ${token}`, ...(storeId ? { 'x-store-id': String(storeId) } : {}) }; return { h, get: (p: string) => send('GET', p, undefined, h), post: (p: string, b: unknown) => send('POST', p, b, h) }; };

const sites: (typeof first & { entityId: number; storeId: number; warehouseId: number; terminalId: number; priceListId: number; customers: number[] })[] = [];
for (const s of SITES) {
  const main = api(), isFirst = s === first;
  const entityId = isFirst ? t.entityId : (await main.post('/legal-entities', { code: s.code, name: s.entity, countryCode: s.cc, taxRegNo: s.tax, address: s.address })).id;
  const storeId = isFirst ? t.storeId : (await main.post('/stores', { legalEntityId: entityId, code: s.store, name: s.name, timezone: s.tz, address: s.address, jurisdictions: s.jurisdictions })).id;
  const store = (await main.get('/stores')).find((x: any) => x.id === storeId), till = (await main.get(`/terminals?storeId=${storeId}`))[0];
  const list = (await main.get('/price-lists')).find((l: any) => l.legalEntityId === entityId && l.isDefault);
  const customers: number[] = [];
  for (const [name, phone] of PEOPLE[s.cc]) customers.push((await api(storeId).post('/customers', { name, phone, homeStoreId: storeId, source: 'STORE', consents: [{ channel: 'SMS', granted: rnd() < 0.7 }] })).id);
  await api(storeId).post('/shifts', { terminalId: till.id, openingCash: s.cc === 'US' ? '200' : '5000' });
  sites.push({ ...s, entityId, storeId, warehouseId: store.defaultWarehouseId, terminalId: till.id, priceListId: list.id, customers });
}
const priced = (bdt: number, s: (typeof SITES)[number]) => Math.max(s.step, Math.round((bdt * s.fx) / s.step) * s.step);
const items: { id: number; bdt: number }[] = []; let n = 0;
for (const [category, products] of CATALOG) {
  const categoryId = (await api().post('/categories', { name: category })).id;
  for (const [title, bdt, sizes] of products) {
    n++; const code = `NK-${String(n).padStart(3, '0')}`;
    const p = await api().post('/products', { title, categoryId, options: sizes ? [{ name: /S|M|L/.test(sizes[0]) && sizes[0].length < 3 ? 'Size' : 'Style', values: sizes }] : undefined, allowLowMargin: true, priceListId: sites[0].priceListId,
      variants: (sizes ?? [null]).map((v, i) => ({ sku: sizes ? `${code}-${i + 1}` : code, barcode: `89${String(n).padStart(4, '0')}${String(i).padStart(2, '0')}7`, optionValues: v ? [v] : undefined, price: String(bdt) })) });
    const variants = (await api(sites[0].storeId).get(`/products/${p.id}`)).variants;
    for (const v of variants) items.push({ id: v.id, bdt });
    for (const s of sites.slice(1)) await api().post('/prices', { priceListId: s.priceListId, prices: variants.map((v: any) => ({ variantId: v.id, price: String(priced(bdt, s)) })), allowLowMargin: true });
  }
}
for (const s of sites) {
  // A few lines start short, so the low-stock and out-of-stock screens have something to show.
  await api(s.storeId).post('/stock/adjustments', { warehouseId: s.warehouseId, type: 'OPENING', note: 'Opening stock', lines: items.map((x, i) => ({ variantId: x.id, quantity: String(i % 11 === 5 ? 30 : int(140, 420)), unitCost: (priced(x.bdt, s) * 0.52).toFixed(2) })) });
}

// Prices were set a moment ago, but the sales below happened over the past weeks.
await withTenant(systemCtx(t.tenantId), (db) => db.exec(`UPDATE dbo.ProductPrices SET EffectiveFrom = DATEADD(DAY, -400, EffectiveFrom) WHERE TenantId = @tid`));
const owner = { ...systemCtx(t.tenantId), userId: t.userId, userName: 'Maya Rahman' } as ReturnType<typeof systemCtx>;
const visits: { s: (typeof sites)[number]; at: Date; recent: boolean }[] = [];
for (const s of sites) {
  const today = businessDate(new Date(), s.tz);
  for (let d = DAYS; d >= 0; d--) {
    const day = addDays(today, -d), weekday = new Date(`${day}T00:00:00Z`).getUTCDay(), busy = (s.cc === 'US' ? [0, 6] : [5, 6]).includes(weekday) ? 1.5 : 1;
    const count = Math.round(s.perDay * busy * (1 + ((DAYS - d) / DAYS) * 0.45) * (0.75 + rnd() * 0.5));
    for (let i = 0; i < count; i++) {
      const at = new Date(Date.parse(`${day}T${pick([10, 11, 12, 13, 15, 16, 17, 18, 18, 19, 19, 20])}:${String(int(0, 59)).padStart(2, '0')}:00Z`) - offset(s.tz, day));
      if (at.getTime() < Date.now()) visits.push({ s, at, recent: d < 6 });
    }
  }
}
visits.sort((a, b) => a.at.getTime() - b.at.getTime());
let sales = 0, returns = 0, short = 0;
for (const { s, at, recent } of visits) {
  const chosen = new Map(Array.from({ length: pick([1, 1, 2, 2, 3, 4]) }, () => [pick(items).id, String(pick([1, 1, 1, 2, 3]))] as const));
  const cart = { items: [...chosen].map(([variantId, quantity]) => ({ variantId, quantity })), customerId: rnd() < 0.55 ? pick(s.customers) : null, orderDiscount: rnd() < 0.12 ? { type: 'PERCENT' as const, value: '10' } : null, buyer: { name: 'Walk-in customer', address: s.address } };
  try {
    const id = await withTenant(owner, async (db) => {
      const q = await price(db, s.storeId, cart, { at }), method = pick(s.tenders), due = method === 'CASH' ? q.cashTotal : q.cart.total;
      return (await createSale(db, s.storeId, { ...cart, terminalId: s.terminalId, payments: [{ method, amount: due.toFixed(2), reference: method === 'CASH' ? undefined : `DEMO${sales}` }] }, { at })).id as number;
    });
    if (++sales % 500 === 0) console.log(`${sales} of about ${visits.length} sales`);
    if (recent && rnd() < 0.05) { const [line] = await withTenant(owner, (db) => saleLines(db, id)); await withTenant(owner, (db) => createReturn(db, id, { lines: [{ saleLineId: line.id, quantity: '1', condition: 'RESTOCK' }], reason: 'Customer changed their mind', terminalId: s.terminalId } as any, null)); returns++; }
  } catch (e: any) { if (e.code !== 'INSUFFICIENT_STOCK') throw e; short++; }
}
/** Minutes east of UTC on that day, as milliseconds. */
function offset(tz: string, day: string) { const at = new Date(`${day}T12:00:00Z`), p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value])); return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - at.getTime(); }
// A cashier for the first store, a supervisor PIN and a live coupon, so approvals and discounts can be tried at the till.
{ const main = api(), role = (await main.get('/roles')).find((r: any) => r.name === 'Cashier'), hire = await main.post('/employees', { name: 'Tania Akter', designation: 'Cashier', storeId: t.storeId, login: { email: 'cashier@demo.test', roles: [{ roleId: role.id, storeId: t.storeId }] } });
  const own = await send('POST', '/auth/login', { email: 'cashier@demo.test', password: hire.temporaryPassword }); await send('POST', '/auth/change-password', { current: hire.temporaryPassword, password: PASSWORD }, { authorization: `Bearer ${own.accessToken}` });
  await main.post('/auth/pin', { pin: '2468', password: PASSWORD });
  const { id } = await main.post('/coupons', { code: 'WELCOME10', name: 'Welcome offer', type: 'PERCENT', value: '10', startsAt: new Date().toISOString() }); for (const action of ['submit', 'approve']) await main.post(`/coupons/${id}/actions`, { action }); }
// The rest of the business: buying, costs, loyalty, marketing and customer care, so no screen is empty.
{ const main = api(), once = () => ({ 'idempotency-key': randomUUID() }), day = (n: number, s = first) => addDays(businessDate(new Date(), s.tz), n);
  const cats: { id: number; name: string }[] = await main.get('/expense-categories'), cat = (re: RegExp) => (cats.find((c) => re.test(c.name)) ?? cats[0]).id;
  const SUPPLIERS: Record<string, [string, string, number, number][]> = { BD: [['Tangail Weavers Co-op', '01711000901', 30, 7], ['Dhamrai Metal Craft', '01811000902', 15, 12], ['Savar Pottery House', '01911000903', 7, 5]], NP: [['Bhaktapur Clay Works', '9801000904', 15, 6]], US: [['Hudson Home Imports', '2125550905', 30, 10]] };
  for (const s of sites) {
    const local = api(s.storeId), cost = (x: { bdt: number }) => (priced(x.bdt, s) * 0.5).toFixed(2); let m = 0;
    for (const [name, phone, paymentTermsDays, leadTimeDays] of SUPPLIERS[s.cc]) {
      const supplierId = (await local.post('/suppliers', { name, phone, paymentTermsDays, leadTimeDays, countryCode: s.cc })).id;
      // One order fully received, billed and paid; one still partly on its way; one waiting for approval.
      for (const stage of ['BILLED', 'PARTIAL', 'DRAFT']) {
        const lines = Array.from({ length: 3 }, () => items[(m += 5) % items.length]).map((x) => ({ variantId: x.id, quantity: String(int(12, 40)), unitCost: cost(x), taxRate: s.cc === 'BD' ? '15' : s.cc === 'NP' ? '13' : '0' }));
        const { id } = await local.post('/purchase-orders', { warehouseId: s.warehouseId, supplierId, expectedAt: day(leadTimeDays, s), lines }); if (stage === 'DRAFT') continue;
        await local.post(`/purchase-orders/${id}/actions`, { action: 'submit' }); if ((await local.get(`/purchase-orders/${id}`)).status === 'PENDING') await local.post(`/purchase-orders/${id}/actions`, { action: 'approve' }); await local.post(`/purchase-orders/${id}/actions`, { action: 'send' });
        const po = await local.get(`/purchase-orders/${id}`); await send('POST', '/grns', { purchaseOrderId: id, supplierDocRef: `CH-${id}`, lines: po.lines.map((l: any, i: number) => ({ poLineId: l.id, accepted: stage === 'PARTIAL' && i ? 0 : Number(l.quantity) - (i === 0 ? 1 : 0), damaged: i === 0 ? 1 : 0 })).filter((l: any) => l.accepted || l.damaged) }, { ...local.h, ...once() });
        if (stage !== 'BILLED') continue; const got = (await local.get(`/purchase-orders/${id}`)).received;
        const bill = await send('POST', '/supplier-invoices', { purchaseOrderId: id, supplierInvoiceNo: `INV-${1000 + id}`, invoiceDate: day(0, s), lines: got.map((g: any) => ({ grnLineId: g.id, quantity: String(Number(g.toInvoice)), unitCost: g.orderedCost, tax: ((Number(g.toInvoice) * Number(g.orderedCost) * Number(g.taxRate ?? 0)) / 100).toFixed(2) })) }, { ...local.h, ...once() });
        if (bill.status === 'POSTED') await send('POST', '/party-payments', { type: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, entityId: s.entityId, storeId: s.storeId, method: 'BANK', amount: String(int(20, 60) * (s.cc === 'US' ? 5 : 100)), reference: `TT-${id}`, note: 'Part payment' }, { ...local.h, ...once() }).catch((e) => console.log(`Skipped a payment: ${e.message}`));
      }
    }
    for (const [description, bdt, re] of [['Shop rent', 85000, /rent/i], ['Electricity', 9200, /electric|utilit/i], ['Packaging bags', 3400, /pack|suppl|office/i], ['Courier', 1800, /transport|deliver|courier/i]] as const) {
      const { id, status } = await send('POST', '/expenses', { storeId: s.storeId, categoryId: cat(re), date: day(-int(0, 6), s), description, payee: description, amount: String(priced(bdt, s)) }, { ...local.h, ...once() }); if (description === 'Courier') continue;
      if (status === 'PENDING') await local.post(`/expenses/${id}/actions`, { action: 'approve' }); await local.post(`/expenses/${id}/actions`, { action: 'pay', method: 'BANK', reference: `EXP-${id}` });
    }
    await send('PUT', '/loyalty/programs', { legalEntityId: s.entityId, name: 'Nokshi Circle', spendPerPoint: s.cc === 'US' ? '1' : '100', pointValue: s.cc === 'US' ? '0.05' : '1', minRedeem: 50, maxRedeemPct: 50, expiryMonths: 12, tierMonths: 12, autoEnrol: true, tiers: [{ name: 'Member', minSpend: '0' }, { name: 'Silver', minSpend: s.cc === 'US' ? '500' : '20000', multiplier: 1.25 }, { name: 'Gold', minSpend: s.cc === 'US' ? '2000' : '80000', multiplier: 1.5 }] }, main.h);
    for (const [i, c] of s.customers.slice(0, 3).entries()) await local.post('/follow-ups', { title: ['Call about the new cushion covers', 'Ask how the dinner set is working out', 'Send the spring catalogue'][i], customerId: c, dueAt: day(i - 1, s), priority: ['HIGH', 'MEDIUM', 'LOW'][i] });
    await local.post('/complaints', { customerId: s.customers[1], category: 'QUALITY', severity: 'HIGH', subject: 'Lamp arrived with a crack', description: 'The base was cracked when the box was opened at home. Would like a replacement.' });
  }
  const vip = (await main.post('/customer-groups', { name: 'Recent regulars', description: 'Three or more orders, bought in the last 30 days', type: 'DYNAMIC', rules: { match: 'ALL', rules: [{ field: 'orders', op: 'gte', value: 3 }, { field: 'daysSincePurchase', op: 'lte', value: 30 }] } })).id;
  await main.post('/customer-groups', { name: 'Interior designers', description: 'Trade customers', type: 'STATIC' });
  const tpl = (await main.post('/templates', { name: 'New arrivals', channel: 'SMS', purpose: 'MARKETING', body: 'Hi {{first_name}}, new cushion covers are in at {{store}}. Show this message for a gift wrap on us.' })).id;
  await main.post('/campaigns', { name: 'Spring arrivals', templateId: tpl, groupId: vip, timezone: first.tz, currency: 'BDT' });
  for (const [name, designation, i] of [['Shuvo Karim', 'Floor manager', 0], ['Anil Tamang', 'Store manager', 1], ['Grace Kim', 'Store manager', 2]] as const) await main.post('/employees', { name, designation, storeId: sites[i].storeId, joinDate: day(-200) });
}
// The tills are closed with the right cash, so the next day starts by opening one.
for (const s of sites) for (const { id } of await api(s.storeId).get(`/shifts?status=OPEN&storeId=${s.storeId}`)) await api(s.storeId).post(`/shifts/${id}/close`, { countedCash: (await api(s.storeId).get(`/shifts/${id}`)).expectedCash });
await seedOnlineShops(base, token, sites, (s) => console.log(s));
await drain(t.tenantId); for (const job of ['analytics.rebuild', 'analytics.customers', 'stock.low']) await runSchedule(job, t.tenantId);
console.log(`Done: ${sales} sales and ${returns} returns (${short} visits found an item out of stock).\nOwner: owner@demo.test (approval PIN 2468)\nCashier: cashier@demo.test\nCoupon: WELCOME10\nPlatform admin: admin@demo.test\nPassword: ${process.env.SEED_PASSWORD ? '(SEED_PASSWORD)' : PASSWORD}`);
await new Promise((r) => server.close(r)); await closePools(); await closeRedis(); process.exit(0);
