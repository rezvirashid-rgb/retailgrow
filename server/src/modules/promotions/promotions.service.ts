import type { Offer } from '@rf/shared';
import { can } from '../../shared/context';
import { rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import * as repo from './promotions.repo';

const view = (i: any) => ({ Code: i.code, Name: i.name, IsAutomatic: i.isAutomatic, Type: i.type, Value: i.value, MaxDiscount: i.maxDiscount, MinBasket: i.minBasket, CurrencyCode: i.currencyCode, StartsAt: i.startsAt && new Date(i.startsAt), EndsAt: i.endsAt === undefined ? undefined : i.endsAt && new Date(i.endsAt), UsageCap: i.usageCap, PerCustomerCap: i.perCustomerCap, CustomerGroupId: i.customerGroupId, StoreId: i.storeId, Scope: i.scope, ScopeIdsJson: i.scopeIds && JSON.stringify(i.scopeIds), Stackable: i.stackable });
export async function save(db: Uow, id: number | null, i: any) {
  if (id) {
    const c = await db.get('Coupons', id, 'Coupon');
    if (!['DRAFT', 'PENDING'].includes(c.status)) throw rule('COUPON_LOCKED', 'An approved offer cannot be edited. Pause it and create a new one.');
    await db.update('Coupons', id, { ...view(i), Status: 'DRAFT' }, i.rowVer);
    await db.audit('UPDATE', 'Coupons', id, { before: c, after: i });
    return { id };
  }
  id = await db.insert('Coupons', { ...view(i), CreatedBy: db.ctx.userId });
  await db.audit('CREATE', 'Coupons', id, { after: i });
  return { id };
}
export async function act(db: Uow, id: number, action: 'submit' | 'approve' | 'reject' | 'pause' | 'resume' | 'archive') {
  if (['approve', 'reject', 'resume'].includes(action) && !can(db.ctx, 'coupons.approve')) throw rule('NEEDS_APPROVER', 'Someone with approval rights must do this');
  const [from, to] = ({ submit: [['DRAFT'], 'PENDING'], approve: [['PENDING'], 'APPROVED'], reject: [['PENDING'], 'DRAFT'], pause: [['APPROVED'], 'PAUSED'], resume: [['PAUSED'], 'APPROVED'], archive: [['DRAFT', 'PENDING', 'APPROVED', 'PAUSED'], 'ARCHIVED'] } as const)[action];
  await db.transition('Coupons', id, [...from], to, action === 'approve' ? { ApprovedBy: db.ctx.userId } : {});
  await db.audit(action.toUpperCase(), 'Coupons', id);
}
function reason(c: Row, o: { storeId: number; currency: string; customerId: number | null; at: Date }): string | null {
  if (c.status !== 'APPROVED') return 'is not active';
  if (c.startsAt > o.at) return 'has not started yet';
  if (c.endsAt && c.endsAt <= o.at) return 'has expired';
  if (c.storeId && c.storeId !== o.storeId) return 'is for another store';
  if (c.currencyCode && c.currencyCode !== o.currency) return 'is for another currency';
  if (c.usageCap !== null && c.usedCount >= c.usageCap) return 'has been fully used';
  if ((c.customerGroupId || c.perCustomerCap !== null) && !o.customerId) return 'needs a customer on the sale';
  if (!c.inGroup) return 'is not available to this customer';
  if (c.perCustomerCap !== null && c.customerUses >= c.perCustomerCap) return 'was already used by this customer';
  return null;
}
const asOffer = (c: Row): Offer => ({ id: c.id, code: c.code, name: c.name, type: c.type, value: c.value, minBasket: c.minBasket, maxDiscount: c.maxDiscount, scope: c.scope, scopeIds: c.scopeIds, stackable: c.stackable });
export const offlineOffers = async (db: Uow, storeId: number, currency: string) => (await repo.forOffline(db, storeId, currency)).map((c) => ({ ...asOffer(c), isAutomatic: !!c.isAutomatic, startsAt: c.startsAt as Date, endsAt: c.endsAt as Date | null }));
/** Offers a till already gave. They count as given, on the terms we have on file; `doubtful` lists those that should not have applied. */
export async function offersGiven(db: Uow, ids: number[], o: { storeId: number; currency: string; customerId: number | null; at: Date }): Promise<{ offers: Offer[]; doubtful: { code: string; reason: string }[] }> {
  const found = ids.length ? await repo.byIds(db, ids, o.customerId) : [];
  return { offers: found.map(asOffer), doubtful: [...found.flatMap((c) => { const why = reason(c, o); return why ? [{ code: c.code as string, reason: why }] : []; }), ...ids.filter((x) => !found.some((c) => c.id === x)).map((x) => ({ code: `#${x}`, reason: 'does not exist' }))] };
}
/** Offers for a cart. A code the cashier typed must work or explain why; automatic offers that do not apply are skipped. */
export async function offersFor(db: Uow, o: { codes: string[]; storeId: number; currency: string; customerId: number | null; at: Date; lenient?: boolean }): Promise<{ offers: Offer[]; rejected: { code: string; reason: string }[] }> {
  const codes = [...new Set(o.codes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const found = await repo.candidates(db, codes, o.customerId), offers: Offer[] = [], rejected: { code: string; reason: string }[] = [];
  for (const c of codes) if (!found.some((f) => f.code === c)) rejected.push({ code: c, reason: 'does not exist' });
  for (const c of found) {
    const why = reason(c, o);
    if (why) { if (codes.includes(c.code)) rejected.push({ code: c.code, reason: why }); continue; }
    offers.push(asOffer(c));
  }
  if (rejected.length && !o.lenient) throw rule('COUPON_REJECTED', `Coupon ${rejected[0].code} ${rejected[0].reason}`, rejected);
  return { offers, rejected };
}
/** An order uses its offers when the goods leave. Until then its use is kept for it, so a single-use code works once and not on five orders at the same time. */
export async function promise(db: Uow, used: { id: number; code: string }[], customerId: number | null) {
  for (const u of [...used].sort((a, b) => a.id - b.id)) {
    const c = await repo.promised(db, u.id, customerId);
    if (c.usageCap !== null && c.usedCount + c.waiting >= c.usageCap) throw rule('COUPON_REJECTED', `Coupon ${u.code} has been fully used`, [{ code: u.code, reason: 'has been fully used' }]);
    if (c.perCustomerCap !== null && c.ownUsed + c.own >= c.perCustomerCap) throw rule('COUPON_REJECTED', `Coupon ${u.code} was already used by this customer`, [{ code: u.code, reason: 'was already used by this customer' }]);
  }
}
export async function redeem(db: Uow, saleId: number, customerId: number | null, used: { id: number; code: string; amount: any }[], force = false) {
  for (const u of [...used].sort((a, b) => a.id - b.id)) {
    if (!await repo.claim(db, u.id, force)) throw rule('COUPON_REJECTED', `Coupon ${u.code} has been fully used`);
    await db.insert('CouponRedemptions', { CouponId: u.id, SaleId: saleId, CustomerId: customerId, Amount: u.amount });
  }
}
