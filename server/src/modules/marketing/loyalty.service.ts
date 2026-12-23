import { D, type Decimal } from '@rf/shared';
import { every, on } from '../../jobs/registry';
import { conflict, notFound, rule } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import { entityContext, storeContext } from '../countries/countries.service';
import { post, type PostLine } from '../finance/posting.service';
import * as repo from './loyalty.repo';

/** Points are money owed to customers: the LOYALTY account always equals outstanding points × the value of a point. */
export const POINTS = { code: 'POINTS', label: 'Loyalty points', kind: 'POINTS' as const };
const gl = (points: number, value: string): PostLine[] => { const v = D(points).times(value); return [{ account: 'LOYALTY_EXPENSE', debit: v }, { account: 'LOYALTY', credit: v }]; };

export interface OpenAccount { program: Row; account: Row }
/** Finds (or opens) the customer's account and locks it, so two tills cannot spend the same points. */
export async function open(db: Uow, entityId: number, customerId: number | null, create = true): Promise<OpenAccount | null> {
  const found = customerId ? await repo.program(db, entityId) : null; if (!found) return null;
  const program = (await repo.holdProgram(db, found.id))!; let account = await repo.lockAccount(db, program.id, customerId!);
  if (!account && create && program.status === 'ACTIVE' && program.autoEnrol) { await repo.enrol(db, program.id, customerId!); account = await repo.lockAccount(db, program.id, customerId!); }
  return account ? { program, account } : null;
}
/** Changes a balance. `lot` marks points that can be spent; negative amounts use the points that expire first. */
async function move(db: Uow, a: OpenAccount, type: 'EARN' | 'REDEEM' | 'RESTORE' | 'REVERSE' | 'EXPIRE' | 'ADJUST', points: number, ref: { saleId?: number | null; returnId?: number | null; note?: string | null } = {}) {
  if (!points) return;
  const lots = await repo.lots(db, a.account.id);
  if (points > 0) {
    const owed = Math.max(0, lots.reduce((n, l) => n + l.remaining, 0) - a.account.points), m = a.program.expiryMonths, at = new Date(); if (m) at.setUTCMonth(at.getUTCMonth() + m);
    await db.insert('LoyaltyLots', { AccountId: a.account.id, Points: points, Remaining: Math.max(0, points - owed), ExpiresAt: m ? at : null, SaleId: ref.saleId });
  } else {
    let left = -points;
    const order = type === 'REVERSE' ? [...lots].sort((x, y) => Number(y.saleId === ref.saleId) - Number(x.saleId === ref.saleId)) : type === 'EXPIRE' ? lots.filter((l) => l.expired) : type === 'REDEEM' ? lots.filter((l) => !l.expired) : lots;
    for (const l of order) { if (!left) break; const n = Math.min(left, l.remaining); await repo.takeLot(db, l.id, n); left -= n; }
  }
  const after = await repo.addPoints(db, a.account.id, points); a.account.points = after;
  await db.insert('LoyaltyTransactions', { AccountId: a.account.id, Type: type, Points: points, BalanceAfter: after, SaleId: ref.saleId, ReturnId: ref.returnId, Note: ref.note, ActorId: db.ctx.userId });
}
/** Checks a payment in points and returns how many points it uses. */
export async function redeemable(db: Uow, a: OpenAccount | null, amount: Decimal, total: Decimal): Promise<number> {
  if (amount.lte(0)) return 0;
  if (!a || a.program.status !== 'ACTIVE') throw rule('NO_LOYALTY', 'This customer cannot pay with points here');
  const p = a.program, points = amount.div(p.pointValue);
  if (!points.isInteger()) throw rule('BAD_POINTS', `Points are worth ${Number(p.pointValue)} each, so the amount must be a multiple of that`);
  if (points.lt(p.minRedeem)) throw rule('MIN_REDEEM', `At least ${p.minRedeem} points must be used at once`);
  if (amount.gt(D(total).times(p.maxRedeemPct).div(100))) throw rule('MAX_REDEEM', `Points can pay for at most ${Number(p.maxRedeemPct)}% of a sale`);
  const usable = Math.min(a.account.points, (await repo.lots(db, a.account.id)).reduce((n, l) => n + (l.expired ? 0 : l.remaining), 0));
  if (points.gt(usable)) throw rule('NOT_ENOUGH_POINTS', `Only ${Math.max(0, usable)} points can be used`, { usable });
  return points.toNumber();
}
/** Points are earned on the value without tax, and not on the part paid with points. */
export function earned(a: OpenAccount | null, net: Decimal, total: Decimal, paidInPoints: Decimal): number {
  if (!a || a.program.status !== 'ACTIVE' || total.lte(0) || net.lte(0)) return 0;
  return net.times(D(1).minus(paidInPoints.div(total))).div(a.program.spendPerPoint).times(a.account.multiplier).floor().toNumber();
}
export async function onSale(db: Uow, a: OpenAccount | null, saleId: number, redeemed: number, earn: number) { if (!a) return; await move(db, a, 'REDEEM', -redeemed, { saleId }); await move(db, a, 'EARN', earn, { saleId }); }
/** Points spent on an order leave the balance at once, so they cannot be spent twice while it waits. */
export const onOrder = (db: Uow, a: OpenAccount, points: number, number: string) => move(db, a, 'REDEEM', -points, { note: number });
/** Gives them back when the order is cancelled. The payment line returned the exact money; this settles any change in what a point is worth. */
export async function onOrderCancelled(db: Uow, o: Row, amount: Decimal): Promise<PostLine[]> {
  const a = o.pointsRedeemed ? await open(db, o.legalEntityId, o.customerId, false) : null; if (!a) return [];
  await move(db, a, 'RESTORE', o.pointsRedeemed, { note: o.number }); const diff = amount.minus(D(o.pointsRedeemed).times(a.program.pointValue));
  return [{ account: 'LOYALTY', debit: diff }, { account: 'LOYALTY_EXPENSE', credit: diff }];
}
export const saleLines = (a: OpenAccount | null, earn: number): PostLine[] => (a && earn ? gl(earn, a.program.pointValue) : []);

/** Takes back the points a sale earned and gives back the points it used, in proportion to what was returned. Returning in steps adds up exactly. */
export async function onReturn(db: Uow, s: Row, returnId: number, r: { before: Decimal; now: Decimal; pointsRefund: Decimal; pointsPaid: Decimal; pointsRefundedBefore: Decimal }): Promise<PostLine[]> {
  if (!s.customerId || (!s.pointsEarned && !s.pointsRedeemed)) return [];
  const a = await open(db, s.legalEntityId, s.customerId, false); if (!a) return [];
  const part = (points: number, before: Decimal, now: Decimal, whole: Decimal) => (whole.lte(0) ? 0 : D(points).times(before.plus(now)).div(whole).round().toNumber() - D(points).times(before).div(whole).round().toNumber());
  const back = part(s.pointsRedeemed, r.pointsRefundedBefore, r.pointsRefund, r.pointsPaid), take = part(s.pointsEarned, r.before, r.now, D(s.total));
  await move(db, a, 'RESTORE', back, { saleId: s.id, returnId }); await move(db, a, 'REVERSE', -take, { saleId: s.id, returnId });
  // The refund line already credited the exact money. Settle the rounding difference to whole points, and any change in point value since.
  const diff = r.pointsRefund.minus(D(back).times(a.program.pointValue));
  return [{ account: 'LOYALTY', debit: diff }, { account: 'LOYALTY_EXPENSE', credit: diff }, ...gl(-take, a.program.pointValue)];
}
const bookDay = async (db: Uow, entityId: number) => { const s = await repo.anyStore(db, entityId); if (!s) throw rule('NO_STORE', 'This entity has no active store'); const c = await storeContext(db, s.id); return { storeId: s.id, date: c.today }; };
export interface ProgramInput { legalEntityId: number; name: string; spendPerPoint: string; pointValue: string; minRedeem: number; maxRedeemPct: number; expiryMonths?: number | null; tierMonths: number; autoEnrol: boolean; status: string; tiers: { id?: number | null; name: string; minSpend: string; multiplier: number; perks?: string | null }[]; rowVer?: string | null }
export async function saveProgram(db: Uow, i: ProgramInput) {
  const { pack } = await entityContext(db, i.legalEntityId), old = await repo.program(db, i.legalEntityId), cur = old ? await repo.lockProgram(db, old.id) : null;
  if (D(i.pointValue).decimalPlaces() > pack.currency.decimals) throw rule('BAD_AMOUNT', `A point’s value can have ${pack.currency.decimals} decimals in ${pack.currency.code}`);
  if (D(i.pointValue).gte(i.spendPerPoint)) throw rule('TOO_GENEROUS', 'A point is worth more than the spending needed to earn it'); if (new Set(i.tiers.map((t) => t.minSpend)).size !== i.tiers.length) throw rule('SAME_LEVEL', 'Two tiers have the same spending level');
  const row = { Name: i.name, SpendPerPoint: i.spendPerPoint, PointValue: i.pointValue, MinRedeem: i.minRedeem, MaxRedeemPct: String(i.maxRedeemPct), ExpiryMonths: i.expiryMonths ?? null, TierMonths: i.tierMonths, AutoEnrol: i.autoEnrol, Status: i.status };
  let id: number; if (cur) { id = cur.id; await db.update('LoyaltyPrograms', id, row, i.rowVer); } else id = await db.insert('LoyaltyPrograms', { ...row, LegalEntityId: i.legalEntityId });
  const keep = new Set(i.tiers.map((t) => t.id).filter(Boolean)), existing = await repo.tiers(db, id); if ([...keep].some((k) => !existing.some((t) => t.id === k))) throw notFound('Tier'); for (const t of existing) if (!keep.has(t.id)) await repo.clearTier(db, t.id);
  for (const t of i.tiers) { const v = { Name: t.name, MinSpend: t.minSpend, Multiplier: String(t.multiplier), Perks: t.perks ?? null }; if (t.id) await db.update('LoyaltyTiers', t.id, v); else await db.insert('LoyaltyTiers', { ...v, ProgramId: id }); }
  if (cur && !D(cur.pointValue).eq(i.pointValue)) { const change = D(i.pointValue).minus(cur.pointValue).times(await repo.outstanding(db, id)); await post(db, { entityId: i.legalEntityId, ...await bookDay(db, i.legalEntityId), sourceType: 'LoyaltyValue', sourceId: id, memo: 'Point value changed', lines: [{ account: 'LOYALTY_EXPENSE', debit: change }, { account: 'LOYALTY', credit: change }] }); }
  await repo.refreshTiers(db, null); await db.audit(cur ? 'UPDATE' : 'CREATE', 'LoyaltyPrograms', id, { before: cur, after: i }); return { id };
}
export const programs = async (db: Uow) => { const out = []; for (const p of await repo.programs(db)) out.push({ ...p, liability: D(p.outstanding).times(p.pointValue).toFixed(4), tiers: await repo.tiers(db, p.id) }); return out; };
export async function enrol(db: Uow, programId: number, customerId: number) { await db.get('LoyaltyPrograms', programId, 'Programme'); await db.get('Customers', customerId, 'Customer'); if (!await repo.enrol(db, programId, customerId)) throw conflict('This customer is already a member', 'ALREADY_MEMBER'); await repo.refreshTiers(db, customerId); }
export async function adjust(db: Uow, programId: number, customerId: number, points: number, note: string) {
  const p = await db.get('LoyaltyPrograms', programId, 'Programme'), a = await open(db, p.legalEntityId, customerId, false); if (!a) throw notFound('Membership'); if (a.account.points + points < 0 && points < 0) throw rule('NOT_ENOUGH_POINTS', `Only ${Math.max(0, a.account.points)} points can be removed`);
  await move(db, a, 'ADJUST', points, { note }); await post(db, { entityId: p.legalEntityId, ...await bookDay(db, p.legalEntityId), sourceType: 'LoyaltyAdjust', sourceId: a.account.id, memo: note, lines: gl(points, a.program.pointValue) }); await db.audit('ADJUST', 'LoyaltyAccounts', a.account.id, { after: { points, note, balance: a.account.points } }); return { points: a.account.points };
}
export async function customerLoyalty(db: Uow, customerId: number, entityId?: number) { await db.get('Customers', customerId, 'Customer'); const rows = await repo.accountsOf(db, customerId); return { accounts: rows.filter((r) => !entityId || r.legalEntityId === entityId).map((r) => ({ ...r, usable: Math.max(0, Math.min(r.points, r.usable)), worth: D(Math.max(0, Math.min(r.points, r.usable))).times(r.pointValue).toFixed(4) })), history: await repo.history(db, customerId) }; }
async function expireOne(db: Uow, x: { programId: number; customerId: number }) {
  const p = await db.get('LoyaltyPrograms', x.programId), a = await open(db, p.legalEntityId, x.customerId, false); if (!a) return;
  const n = (await repo.lots(db, a.account.id)).filter((l) => l.expired).reduce((s, l) => s + l.remaining, 0); if (!n) return;
  await move(db, a, 'EXPIRE', -n); await post(db, { entityId: p.legalEntityId, ...await bookDay(db, p.legalEntityId), sourceType: 'LoyaltyExpiry', sourceId: a.account.id, shiftIfClosed: true, lines: gl(-n, a.program.pointValue) });
}
every('loyalty.daily', 24 * 60, async (ctx) => { for (let round = 0; round < 100; round++) { const list = await withTenant(ctx, repo.expiring); for (const x of list) await withTenant(ctx, (db) => expireOne(db, x)); if (list.length < 200) break; } await withTenant(ctx, (db) => repo.refreshTiers(db, null)); });
on('sale.completed', (ctx, p) => (p.customerId ? withTenant(ctx, async (db) => { await repo.refreshTiers(db, p.customerId); }) : Promise.resolve()));
