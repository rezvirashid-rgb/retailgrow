/** Demo business trading in three countries: `npm run seed`. Uses the public API for setup, so it also exercises it. */
import { createHash } from 'node:crypto';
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
const api = (storeId?: number) => { const h: Record<string, string> = { authorization: `Bearer ${token}`, ...(storeId ? { 'x-store-id': String(storeId) } : {}) }; return { get: (p: string) => send('GET', p, undefined, h), post: (p: string, b: unknown) => send('POST', p, b, h) }; };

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
await drain(t.tenantId); for (const job of ['analytics.rebuild', 'analytics.customers', 'stock.low']) await runSchedule(job, t.tenantId);
console.log(`Done: ${sales} sales and ${returns} returns (${short} visits found an item out of stock).\nOwner: owner@demo.test (approval PIN 2468)\nCashier: cashier@demo.test\nCoupon: WELCOME10\nPlatform admin: admin@demo.test\nPassword: ${process.env.SEED_PASSWORD ? '(SEED_PASSWORD)' : PASSWORD}`);
await new Promise((r) => server.close(r)); await closePools(); await closeRedis(); process.exit(0);
