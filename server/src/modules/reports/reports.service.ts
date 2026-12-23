import { addDays, D, type Permission } from '@rf/shared';
import { every, on } from '../../jobs/registry';
import { can, type Ctx } from '../../shared/context';
import { badRequest } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import * as notices from '../notifications/notifications.repo';
import { notifyHolders } from '../notifications/notifications.service';
import { getSettings } from '../settings/settings.service';
import * as repo from './reports.repo';

on('sale.completed', (ctx, p) => withTenant(ctx, async (db) => { await repo.markDirty(db, 'Sales', p.saleId); if (p.customerId) await repo.customerStats(db, p.customerId); }));
on('return.completed', (ctx, p) => withTenant(ctx, async (db) => { await repo.markDirty(db, 'Returns', p.returnId); if (p.customerId) await repo.customerStats(db, p.customerId); }));
/** One transaction per store-day keeps locks short. */
export async function rebuild(ctx: Ctx, limit = 500) { let n = 0; while (n < limit && await withTenant(ctx, repo.rebuildNext)) n++; return n; }
every('analytics.rebuild', 2, (ctx) => rebuild(ctx));
every('analytics.customers', 24 * 60, (ctx) => withTenant(ctx, async (db) => { await repo.customerStats(db, null); await repo.scoreCustomers(db); }));
/** Repairs aggregates that were lost, for example after restoring an older backup. Normally finds nothing. */
every('analytics.verify', 24 * 60, (ctx) => withTenant(ctx, async (db) => { if ((await repo.drift(db)).length) await repo.markAllDirty(db); }));
every('stock.low', 24 * 60, (ctx) => withTenant(ctx, async (db) => {
  const day = new Date().toISOString().slice(0, 10);
  for (const r of await notices.lowStock(db, (await getSettings(db)).stock.lowStockDefault)) await notifyHolders(db, 'purchases.write', r.storeId, { type: 'STOCK', title: `${r.items} ${r.items === 1 ? 'item is' : 'items are'} low in ${r.storeName}`, body: r.out ? `${r.out} out of stock` : null, link: '/purchase-orders/suggestions', key: `low:${r.storeId}:${day}` });
}));
every('notifications.purge', 24 * 60, (ctx) => withTenant(ctx, async (db) => { await notices.purge(db, (await getSettings(db)).retention.notificationDays); }));

export const seesCost = (db: Uow) => can(db.ctx, 'pricing.cost') || can(db.ctx, 'finance.read');
/** Adds margin for people allowed to see cost, and removes cost for everyone else. */
export const withMargin = (db: Uow, rows: Row[]) => rows.map(({ cost, value, valueOver90, ...r }) => (seesCost(db) ? { ...r, ...(cost !== undefined ? { cost, profit: D(r.net).minus(cost).toFixed(4), marginPct: D(r.net).isZero() ? null : D(r.net).minus(cost).div(r.net).times(100).toFixed(1) } : {}), ...(value !== undefined ? { value } : {}), ...(valueOver90 !== undefined ? { valueOver90 } : {}) } : r));
const finish = (db: Uow, rows: Row[]) => withMargin(db, rows).map((r) => ('orders' in r ? { ...r, averageOrder: r.orders ? D(r.sales).div(r.orders).toFixed(4) : null } : r));
export function checkRange(r: { from: string; to: string }) { if (r.to < r.from) throw badRequest('The end date is before the start date'); if ((Date.parse(r.to) - Date.parse(r.from)) / 864e5 > 731) throw badRequest('Choose a period of two years or less'); }
export async function sales(db: Uow, by: string, r: repo.Range & { limit: number }) {
  checkRange(r); const scope = db.inStores('x.StoreId', 'reports.view');
  return finish(db, by === 'product' || by === 'category' || by === 'brand' ? await repo.productsBy(db, by, r, scope, r.limit) : await repo.salesBy(db, by, r, scope));
}
export async function customers(db: Uow, r: repo.Range) {
  checkRange(r); const scope = db.inStores('s.StoreId', 'reports.view'), mix = await repo.customerMix(db, r, scope), rep = await repo.repeatRate(db, r, scope), co = await repo.cohorts(db, 12, scope), all = scope === null;
  const cohorts = [...new Set(co.map((c) => c.cohort))].map((c) => { const rows = co.filter((x) => x.cohort === c), size = rows.find((x) => x.monthNo === 0)?.customers ?? 0; return { cohort: c, size, months: rows.map((x) => ({ month: x.monthNo, customers: x.customers, pct: size ? Math.round((x.customers / size) * 1000) / 10 : null })) }; });
  // Lifetime figures mix every store, so people limited to some stores do not get them.
  return { mix: mix.map((m) => { const x = rep.find((y) => y.currencyCode === m.currencyCode); return { ...m, repeatRatePct: x?.buyers ? Math.round((x.repeatBuyers / x.buyers) * 1000) / 10 : null }; }), cohorts, segments: all ? await repo.segments(db) : null, top: all && can(db.ctx, 'customers.read') ? await repo.topCustomers(db, 20) : null };
}
/** Several currencies are shown side by side. The combined figure exists only when the tenant chose a reporting currency and entered every rate. */
async function combined(db: Uow, totals: Row[], day: string) {
  const to = (await getSettings(db)).reportingCurrency; if (!to || !totals.length || (totals.length === 1 && totals[0].currencyCode === to)) return null;
  let sum = D(0), net = D(0); const rates: Row[] = [], missing: string[] = [];
  for (const t of totals) { const r = t.currencyCode === to ? { rate: '1', inverse: false, effectiveFrom: day } : await repo.rateAt(db, t.currencyCode, to, day); if (!r) { missing.push(t.currencyCode); continue; } const by = r.inverse ? D(1).div(r.rate) : D(r.rate); sum = sum.plus(by.times(t.total)); net = net.plus(by.times(t.net)); if (t.currencyCode !== to) rates.push({ from: t.currencyCode, rate: by.toFixed(8), effectiveFrom: r.effectiveFrom }); }
  return missing.length ? { currency: to, missing } : { currency: to, total: sum.toFixed(2), net: net.toFixed(2), rates, missing };
}
export async function dashboard(db: Uow, r: repo.Range) {
  checkRange(r); const days = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 864e5) + 1, prev = { ...r, from: addDays(r.from, -days), to: addDays(r.from, -1) };
  const money = (['reports.view', 'sales.read'] as Permission[]).find((p) => can(db.ctx, p)), scope = money ? db.inStores('x.StoreId', money) : null, has = (p: Permission) => (can(db.ctx, p) ? db.inStores('x.StoreId', p) : false as const);
  const waiting = await repo.waiting(db, { returns: has('returns.approve'), purchaseOrders: has('purchases.approve'), supplierInvoices: has('purchases.approve'), expenses: has('expenses.approve'), orders: has('orders.write'), complaints: has('complaints.manage'), breachedComplaints: has('complaints.manage'), followUps: can(db.ctx, 'followups.manage') ? null : false, openShifts: has('shifts.manage') }, db.ctx.userId);
  const stock = can(db.ctx, 'stock.read') ? withMargin(db, await repo.stockSummary(db, r, db.inStores('w.StoreId', 'stock.read'), (await getSettings(db)).stock.lowStockDefault)) : null;
  if (!money) return { period: r, previous: prev, sales: null, stock, waiting };
  const now = finish(db, await repo.salesBy(db, 'total', r, scope)), before = finish(db, await repo.salesBy(db, 'total', prev, scope)), change = (a: string, b?: string) => (!b || D(b).isZero() ? null : D(a).minus(b).div(D(b).abs()).times(100).toFixed(1));
  return { period: r, previous: prev, waiting, stock, sales: { totals: now.map((t) => { const b = before.find((x) => x.currencyCode === t.currencyCode); return { ...t, previous: b ?? null, changePct: { total: change(t.total, b?.total), orders: change(String(t.orders), b && String(b.orders)), averageOrder: t.averageOrder && b?.averageOrder ? change(t.averageOrder, b.averageOrder) : null } }; }), combined: await combined(db, now, r.to),
    byDay: finish(db, await repo.salesBy(db, 'day', r, scope)), previousByDay: finish(db, await repo.salesBy(db, 'day', prev, scope)), byCategory: withMargin(db, await repo.productsBy(db, 'category', r, scope, 6)), topProducts: withMargin(db, await repo.productsBy(db, 'product', r, scope, 5)), tenders: await repo.tenders(db, r, scope?.replaceAll('x.', 's.') ?? null), recent: await repo.recentSales(db, r.storeId ?? null, scope) } };
}
