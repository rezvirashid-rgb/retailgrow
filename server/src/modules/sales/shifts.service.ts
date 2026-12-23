import { D, businessDate, sum } from '@rf/shared';
import { can, requirePerm } from '../../shared/context';
import { conflict, forbidden, notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { storeContext } from '../countries/countries.service';
import { post } from '../finance/posting.service';
import { getSettings } from '../settings/settings.service';
import * as repo from './sales.repo';

export async function terminalOf(db: Uow, terminalId: number, storeId: number): Promise<Row> {
  const t = await db.get('Terminals', terminalId, 'Terminal');
  if (t.storeId !== storeId) throw rule('WRONG_STORE', 'This terminal belongs to another store');
  if (t.status !== 'ACTIVE') throw rule('TERMINAL_INACTIVE', 'This terminal is not active');
  return t;
}
/** The open shift a cash movement belongs to. Its row stays share-locked, so the shift cannot close mid-sale. */
export async function shiftFor(db: Uow, terminalId: number | null | undefined, needed: boolean): Promise<Row | null> {
  const s = terminalId ? await repo.openShift(db, terminalId) : null;
  if (!s) { if (needed) throw rule('SHIFT_REQUIRED', 'Open a shift on this terminal first'); return null; }
  if (s.userId !== db.ctx.userId && !can(db.ctx, 'shifts.manage', s.storeId)) throw rule('SHIFT_OF_OTHER', `${s.userName} has a shift open on this terminal`);
  return s;
}
export async function open(db: Uow, i: { terminalId: number; openingCash: string }) {
  const t = await db.get('Terminals', i.terminalId, 'Terminal'); requirePerm(db.ctx, 'pos.sell', t.storeId);
  await terminalOf(db, t.id, t.storeId);
  const c = await storeContext(db, t.storeId);
  if (await repo.openShift(db, t.id)) throw conflict('A shift is already open on this terminal', 'SHIFT_OPEN');
  const id = await db.insert('Shifts', { StoreId: t.storeId, TerminalId: t.id, UserId: db.ctx.userId, UserName: db.ctx.userName, OpeningCash: i.openingCash });
  // The drawer already holds what was counted at the last close. Only the difference came from, or went to, the bank.
  const diff = D(i.openingCash).minus((await repo.lastClosed(db, t.id))?.countedCash ?? 0);
  await post(db, { entityId: c.entity.id, storeId: t.storeId, date: c.today, sourceType: 'Shift', sourceId: id, memo: 'Opening float', shiftIfClosed: true, lines: diff.gte(0) ? [{ account: 'CASH', debit: diff }, { account: 'BANK', credit: diff }] : [{ account: 'BANK', debit: diff.neg() }, { account: 'CASH', credit: diff.neg() }] });
  await db.audit('OPEN', 'Shifts', id, { after: i, storeId: t.storeId });
  return { id };
}
async function mine(db: Uow, id: number, perm: 'pos.sell' | 'shifts.manage' = 'pos.sell'): Promise<Row> {
  const s = await repo.lockShift(db, id); if (!s) throw notFound('Shift');
  requirePerm(db.ctx, perm, s.storeId);
  if (s.userId !== db.ctx.userId && !can(db.ctx, 'shifts.manage', s.storeId)) throw forbidden('This is someone else’s shift');
  return s;
}
export async function cashMovement(db: Uow, id: number, i: { type: 'PAY_IN' | 'PAY_OUT' | 'BANK_DROP'; amount: string; reason: string }) {
  const s = await mine(db, id), c = await storeContext(db, s.storeId), a = D(i.amount);
  if (s.status !== 'OPEN') throw rule('SHIFT_CLOSED', 'This shift is closed');
  if (a.lte(0)) throw rule('BAD_AMOUNT', 'Enter an amount above zero');
  if (i.type !== 'PAY_IN' && a.gt(expected(s, await repo.shiftTotals(db, id)))) throw rule('NOT_ENOUGH_CASH', 'The drawer does not hold that much cash');
  const m = await db.insert('CashMovements', { ShiftId: id, Type: i.type, Amount: a, Reason: i.reason, ActorId: db.ctx.userId });
  const other = i.type === 'PAY_OUT' ? 'EXPENSE' : 'BANK';
  await post(db, { entityId: c.entity.id, storeId: s.storeId, date: c.today, sourceType: 'CashMovement', sourceId: m, memo: i.reason, shiftIfClosed: true, lines: i.type === 'PAY_IN' ? [{ account: 'CASH', debit: a }, { account: other, credit: a }] : [{ account: other, debit: a }, { account: 'CASH', credit: a }] });
  await db.audit(i.type, 'Shifts', id, { after: i, storeId: s.storeId });
  return { id: m };
}
type Totals = Awaited<ReturnType<typeof repo.shiftTotals>>;
function expected(s: Row, t: Totals) {
  const cash = (rows: Row[]) => sum(rows.filter((r) => r.kind === 'CASH').map((r) => r.amount)), moved = (type: string) => sum(t.movements.filter((m) => m.type === type).map((m) => m.amount));
  return D(s.openingCash).plus(cash(t.payments)).minus(cash(t.refunds)).plus(moved('PAY_IN')).minus(moved('PAY_OUT')).minus(moved('BANK_DROP'));
}
/** X report while open, Z report once closed. A cashier counts blind: expected cash is hidden until the shift closes. */
export async function report(db: Uow, id: number) {
  const s = await mine(db, id);
  if (s.status === 'CLOSED') return s;
  const t = await repo.shiftTotals(db, id), seeAll = can(db.ctx, 'shifts.manage', s.storeId);
  if (!seeAll) { t.payments = t.payments.filter((p) => p.kind !== 'CASH'); t.sales = { count: t.sales.count }; }
  return { ...s, expectedCash: seeAll ? expected(s, t).toFixed(4) : null, report: t };
}
export async function current(db: Uow, terminalId: number) { const s = await repo.openShift(db, terminalId); return s ? { id: s.id, userId: s.userId, userName: s.userName, openedAt: s.openedAt, openingCash: s.openingCash, terminalId: s.terminalId, terminalCode: s.terminalCode, mine: s.userId === db.ctx.userId } : null; }
export async function close(db: Uow, id: number, i: { countedCash: string; denominations?: Record<string, number> | null; note?: string | null }) {
  const s = await mine(db, id);
  if (s.status !== 'OPEN') throw rule('SHIFT_CLOSED', 'This shift is already closed');
  const c = await storeContext(db, s.storeId), t = await repo.shiftTotals(db, id), exp = expected(s, t), variance = D(i.countedCash).minus(exp), alert = (await getSettings(db)).pos.cashVarianceAlert;
  if (variance.abs().gt(alert) && !i.note) throw rule('NOTE_REQUIRED', 'The cash count is far from what is expected. Recount, or add a note to explain it.');
  await db.transition('Shifts', id, ['OPEN'], 'CLOSED', { ClosedAt: new Date(), ClosedBy: db.ctx.userId, ExpectedCash: exp, CountedCash: i.countedCash, Variance: variance, Note: i.note ?? null, DenominationsJson: i.denominations ? JSON.stringify(i.denominations) : null, ReportJson: JSON.stringify(t) });
  if (!variance.isZero()) await post(db, { entityId: c.entity.id, storeId: s.storeId, date: businessDate(new Date(), c.store.timezone), sourceType: 'ShiftClose', sourceId: id, memo: 'Cash over or short', shiftIfClosed: true, lines: variance.gt(0) ? [{ account: 'CASH', debit: variance }, { account: 'CASH_OVER_SHORT', credit: variance }] : [{ account: 'CASH_OVER_SHORT', debit: variance.neg() }, { account: 'CASH', credit: variance.neg() }] });
  await db.audit('CLOSE', 'Shifts', id, { after: { expected: exp, counted: i.countedCash, variance }, storeId: s.storeId });
  await db.emit('shift.closed', { shiftId: id, storeId: s.storeId, variance: variance.toFixed(4), userName: s.userName });
  return { expectedCash: exp.toFixed(4), countedCash: D(i.countedCash).toFixed(4), variance: variance.toFixed(4) };
}
