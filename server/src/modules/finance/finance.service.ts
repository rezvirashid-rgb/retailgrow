import { D, addDays, businessDate, daysBetween, fiscalYearOf, sum, type Decimal } from '@rf/shared';
import { requirePerm, storesFor } from '../../shared/context';
import { badRequest, conflict, forbidden, notFound, rule } from '../../shared/errors';
import type { PageQuery, Row, Uow } from '../../shared/uow';
import { entityContext, storeContext } from '../countries/countries.service';
import { fileUrl } from '../files/files.service';
import { claimFile } from '../purchases/purchases.repo';
import * as sales from '../sales/sales.repo';
import { TENDER_ACCOUNT } from '../sales/sales.service';
import { shiftFor, terminalOf } from '../sales/shifts.service';
import { getSettings } from '../settings/settings.service';
import * as repo from './finance.repo';
import { entryLines } from './posting.repo';
import { post, type PostLine } from './posting.service';

/** Books belong to a legal entity, not a store, so a role limited to some stores cannot open them. */
export function requireBooks(db: Uow, perm: 'finance.read' | 'finance.post' | 'finance.close') { requirePerm(db.ctx, perm); if (storesFor(db.ctx, perm) !== null) throw forbidden('Your role is limited to some stores, and the books cover the whole legal entity'); }
const today = async (db: Uow, entityId: number) => ({ ...await entityContext(db, entityId), date: businessDate(new Date(), await repo.zone(db, entityId)) });

// Journals ------------------------------------------------------------------------------------------------------------
const CONTROL = ['AR', 'AP', 'INVENTORY', 'GRNI', 'DEPOSITS', 'LOYALTY'];
export async function manualJournal(db: Uow, i: { entityId: number; storeId?: number | null; date: string; memo: string; lines: { accountId: number; debit: string; credit: string; memo?: string | null }[] }) {
  requireBooks(db, 'finance.post');
  const { entity, date } = await today(db, i.entityId); if (i.date > addDays(date, 1)) throw rule('FUTURE_DATE', 'Journals cannot be dated in the future');
  if (i.storeId && (await db.get('Stores', i.storeId, 'Store')).legalEntityId !== entity.id) throw badRequest('That store belongs to another legal entity');
  const accounts = await repo.accounts(db, entity.id);
  for (const l of i.lines) { const a = accounts.find((x) => x.id === l.accountId); if (a && CONTROL.includes(a.systemKey)) throw rule('CONTROL_ACCOUNT', `${a.name} is kept by the system. Use a receipt, payment or stock adjustment instead.`); if (D(l.debit).gt(0) === D(l.credit).gt(0)) throw badRequest('Each line needs either a debit or a credit'); }
  const id = await post(db, { entityId: entity.id, storeId: i.storeId, date: i.date, sourceType: 'Manual', sourceId: null, memo: i.memo, lines: i.lines.map((l) => ({ account: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo })) });
  if (!id) throw badRequest('This journal has no effect');
  await db.audit('POST', 'JournalEntries', id, { after: i }); return { id };
}
/** Entries are never edited. A mistake is cancelled by an equal and opposite entry. */
export async function reverse(db: Uow, entryId: number, memo: string, date?: string): Promise<number> {
  const e = await db.get('JournalEntries', entryId, 'Journal'), lines = await entryLines(db, entryId);
  return post(db, { entityId: e.legalEntityId, storeId: e.storeId, date: date ?? e.entryDate, shiftIfClosed: !date, sourceType: e.sourceType, sourceId: e.sourceId, memo, reversalOfId: entryId, lines: lines.map((l): PostLine => ({ account: l.systemKey ?? l.accountId, debit: l.credit, credit: l.debit, party: l.partyId ? { type: l.partyType, id: l.partyId } : null, memo: l.memo })) });
}
export async function reverseManual(db: Uow, id: number, reason: string) {
  requireBooks(db, 'finance.post');
  const e = await db.get('JournalEntries', id, 'Journal');
  if (e.sourceType !== 'Manual' || e.reversalOfId) throw rule('NOT_MANUAL', 'Only manual journals can be reversed here. Void or return the original document instead.');
  const r = await reverse(db, id, `Reversal: ${reason}`); await db.audit('REVERSE', 'JournalEntries', id, { after: { reason, reversal: r } }); return { id: r };
}
export async function journal(db: Uow, id: number) { requireBooks(db, 'finance.read'); return { ...await db.get('JournalEntries', id, 'Journal'), lines: await entryLines(db, id) }; }
export async function saveAccount(db: Uow, id: number | null, i: { entityId?: number; code?: string; name?: string; type?: string; status?: string; rowVer?: string | null }) {
  requireBooks(db, 'finance.post');
  if (!id) { await entityContext(db, i.entityId!); id = await db.insert('Accounts', { LegalEntityId: i.entityId, Code: i.code, Name: i.name, Type: i.type }); await db.audit('CREATE', 'Accounts', id, { after: i }); return { id }; }
  const a = await db.get('Accounts', id, 'Account');
  if (a.systemKey && i.status === 'INACTIVE') throw rule('SYSTEM_ACCOUNT', 'Automatic postings use this account, so it must stay active');
  await db.update('Accounts', id, { Name: i.name, Status: i.status }, i.rowVer); await db.audit('UPDATE', 'Accounts', id, { before: a, after: i }); return { id };
}

// Reports -------------------------------------------------------------------------------------------------------------
export async function trialBalance(db: Uow, q: { entityId: number; from: string; to: string }) {
  requireBooks(db, 'finance.read'); const { entity } = await entityContext(db, q.entityId), rows = await repo.balances(db, q.entityId, q.from, q.to);
  return { currency: entity.currencyCode, ...q, rows, totals: { debit: sum(rows.map((r) => r.debit)).toFixed(4), credit: sum(rows.map((r) => r.credit)).toFixed(4), closing: sum(rows.map((r) => r.closing)).toFixed(4) } };
}
export async function profitAndLoss(db: Uow, q: { entityId: number; from: string; to: string; storeId?: number }) {
  requireBooks(db, 'finance.read'); const { entity } = await entityContext(db, q.entityId), rows = (await repo.balances(db, q.entityId, q.from, q.to, q.storeId)).map((r): Row & { amount: Decimal } => ({ code: r.code, name: r.name, type: r.type, systemKey: r.systemKey, amount: D(r.credit).minus(r.debit) }));
  const part = (f: (r: Row) => boolean) => rows.filter((r) => f(r) && !r.amount.isZero()), total = (l: Row[]) => sum(l.map((r) => r.amount as Decimal));
  const income = part((r) => r.type === 'INCOME'), cost = part((r) => r.type === 'EXPENSE' && ['COGS', 'STOCK_ADJUSTMENT', 'PRICE_VARIANCE'].includes(r.systemKey)), expense = part((r) => r.type === 'EXPENSE' && !['COGS', 'STOCK_ADJUSTMENT', 'PRICE_VARIANCE'].includes(r.systemKey));
  const show = (l: Row[], s: number) => l.map((r) => ({ code: r.code, name: r.name, amount: (r.amount as Decimal).times(s).toFixed(4) }));
  return { currency: entity.currencyCode, ...q, income: show(income, 1), costOfSales: show(cost, -1), expenses: show(expense, -1), totals: { income: total(income).toFixed(4), costOfSales: total(cost).neg().toFixed(4), grossProfit: total(income).plus(total(cost)).toFixed(4), expenses: total(expense).neg().toFixed(4), netProfit: total(income).plus(total(cost)).plus(total(expense)).toFixed(4) } };
}
export async function balanceSheet(db: Uow, q: { entityId: number; to: string }) {
  requireBooks(db, 'finance.read'); const { entity, pack } = await entityContext(db, q.entityId), fy = fiscalYearOf(q.to, entity.settings?.fiscalYear ? { ...pack.fiscalYear, ...entity.settings.fiscalYear } : pack.fiscalYear), rows = await repo.balances(db, q.entityId, fy.start, q.to);
  const pick = (type: string, s: number) => rows.filter((r) => r.type === type && !D(r.closing).isZero()).map((r) => ({ code: r.code, name: r.name, amount: D(r.closing).times(s).toFixed(4) }));
  const pl = rows.filter((r) => ['INCOME', 'EXPENSE'].includes(r.type)), current = sum(pl.map((r) => D(r.credit).minus(r.debit))), earlier = sum(pl.map((r) => D(r.opening).neg()));
  const assets = pick('ASSET', 1), liabilities = pick('LIABILITY', -1), equity = [...pick('EQUITY', -1), { code: '', name: 'Profit from earlier years', amount: earlier.toFixed(4) }, { code: '', name: `Profit this year (${fy.label})`, amount: current.toFixed(4) }].filter((r) => Number(r.amount));
  const t = (l: { amount: string }[]) => sum(l.map((r) => r.amount)).toFixed(4);
  return { currency: entity.currencyCode, ...q, fiscalYear: fy, assets, liabilities, equity, totals: { assets: t(assets), liabilities: t(liabilities), equity: t(equity), liabilitiesAndEquity: t([...liabilities, ...equity]) } };
}
export async function generalLedger(db: Uow, accountId: number, q: { from: string; to: string }) {
  requireBooks(db, 'finance.read'); const a = await db.get('Accounts', accountId, 'Account'); let run = D(await repo.accountOpening(db, accountId, q.from)); const opening = run.toFixed(4);
  return { account: a, ...q, opening, lines: (await repo.accountLines(db, accountId, q.from, q.to)).map((l) => { run = run.plus(l.debit).minus(l.credit); return { ...l, balance: run.toFixed(4) }; }), closing: run.toFixed(4) };
}
export async function periods(db: Uow) {
  requireBooks(db, 'finance.read'); const out = [];
  for (const l of await repo.locks(db)) { const { pack, entity } = await entityContext(db, l.legalEntityId); out.push({ ...l, fiscalYear: fiscalYearOf(new Date().toISOString().slice(0, 10), entity.settings?.fiscalYear ? { ...pack.fiscalYear, ...entity.settings.fiscalYear } : pack.fiscalYear) }); }
  return out;
}
/** Closing refuses while anything dated inside the period is unfinished. Moving the date back reopens it, and is audited. */
export async function closePeriod(db: Uow, i: { entityId: number; through: string; reason?: string | null }) {
  requireBooks(db, 'finance.close');
  if (i.through >= (await today(db, i.entityId)).date) throw rule('PERIOD_OPEN', 'Only days that have ended can be closed');
  const cur = (await repo.locks(db)).find((l) => l.legalEntityId === i.entityId)!.lockedThrough, reopening = cur && i.through < cur;
  if (reopening && !i.reason) throw rule('REASON_REQUIRED', 'Give a reason for reopening the books');
  if (!reopening) { const p = (await repo.pendingBefore(db, i.entityId, i.through))!, left = [p.openShifts && `${p.openShifts} open shifts`, p.pendingExpenses && `${p.pendingExpenses} expenses waiting for approval`, p.heldInvoices && `${p.heldInvoices} held supplier invoices`].filter(Boolean); if (left.length) throw rule('PERIOD_UNFINISHED', `Finish these first: ${left.join(', ')}`); }
  await repo.setLock(db, i.entityId, i.through); await db.audit(reopening ? 'REOPEN_PERIOD' : 'CLOSE_PERIOD', 'PeriodLocks', i.entityId, { before: { through: cur }, after: i }); return { lockedThrough: i.through };
}

// Customer and supplier ledgers ---------------------------------------------------------------------------------------
type Party = 'CUSTOMER' | 'SUPPLIER';
/** Running statement plus ageing. Payments settle the oldest charges first. */
export async function statement(db: Uow, type: Party, partyId: number, entityId: number, q: { from?: string; to?: string } = {}) {
  requireBooks(db, 'finance.read'); const p = await db.get(type === 'CUSTOMER' ? 'Customers' : 'Suppliers', partyId, type === 'CUSTOMER' ? 'Customer' : 'Supplier'), { entity, date } = await today(db, entityId), sign = type === 'CUSTOMER' ? 1 : -1;
  const lines = (await repo.partyLines(db, type, partyId, entityId)).map((l) => ({ ...l, amount: D(l.debit).minus(l.credit).times(sign) }) as Row & { amount: Decimal });
  let run = D(0), opening = D(0); const out: Row[] = [];
  for (const l of lines) { if (q.to && l.entryDate > q.to) continue; run = run.plus(l.amount); if (q.from && l.entryDate < q.from) { opening = run; continue; } out.push({ entryId: l.entryId, date: l.entryDate, type: l.sourceType, sourceId: l.sourceId, reference: l.reference, memo: l.memo, charge: l.amount.gt(0) ? l.amount.toFixed(4) : null, credit: l.amount.lt(0) ? l.amount.neg().toFixed(4) : null, balance: run.toFixed(4) }); }
  let paid = sum(lines.filter((l) => l.amount.lt(0)).map((l) => l.amount.neg())); const ageing = { notDue: D(0), d30: D(0), d60: D(0), d90: D(0), older: D(0) };
  for (const l of lines.filter((x) => x.amount.gt(0)).sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0))) { const used = paid.lt(l.amount) ? paid : l.amount; paid = paid.minus(used); const open = l.amount.minus(used), late = daysBetween(l.dueDate, date), k = late <= 0 ? 'notDue' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'older'; ageing[k] = ageing[k].plus(open); }
  return { party: { id: p.id, name: p.name, phone: p.phone, email: p.email }, entity: { id: entity.id, name: entity.name }, currency: entity.currencyCode, opening: opening.toFixed(4), lines: out, closing: run.toFixed(4), balance: sum(lines.map((l) => l.amount)).toFixed(4), ageing: Object.fromEntries(Object.entries(ageing).map(([k, v]) => [k, v.toFixed(4)])), advance: paid.toFixed(4) };
}
export async function recordPayment(db: Uow, i: { type: 'RECEIPT' | 'PAYMENT' | 'OPENING'; partyType: Party; partyId: number; entityId: number; storeId?: number | null; date?: string; method?: string | null; amount: string; reference?: string | null; note?: string | null; terminalId?: number | null; advance?: boolean }) {
  requireBooks(db, 'finance.post');
  const { pack, entity, date: now } = await today(db, i.entityId), party = await repo.lockParty(db, i.partyType, i.partyId), amount = D(i.amount), date = i.date ?? now;
  if (!party) throw notFound(i.partyType === 'CUSTOMER' ? 'Customer' : 'Supplier');
  if (amount.lte(0)) throw rule('BAD_AMOUNT', 'Enter an amount above zero'); if (date > addDays(now, 1)) throw rule('FUTURE_DATE', 'Payments cannot be dated in the future');
  if (i.type !== 'OPENING' && (i.type === 'RECEIPT') !== (i.partyType === 'CUSTOMER')) throw badRequest('Receipts are from customers and payments are to suppliers');
  const t = i.type === 'OPENING' ? null : pack.tenders.find((x) => x.code === i.method); if (i.type !== 'OPENING' && !t) throw rule('UNKNOWN_TENDER', 'Choose how it was paid');
  if (t && !i.advance) { const owed = D((await statement(db, i.partyType, i.partyId, entity.id)).balance); if (amount.gt(owed)) throw rule('MORE_THAN_OWED', `Only ${pack.currency.symbol} ${owed.toFixed(pack.currency.decimals)} is outstanding. Record the rest as an advance if that is intended.`, { owed: owed.toFixed(4) }); }
  const id = await db.insert('PartyPayments', { Number: await db.nextNumber(i.type === 'RECEIPT' ? 'RCT' : i.type === 'PAYMENT' ? 'PAY' : 'OPB'), Type: i.type, PartyType: i.partyType, PartyId: i.partyId, LegalEntityId: entity.id, StoreId: i.storeId, PaymentDate: date, Method: t?.code, Kind: t?.kind, Amount: amount, CurrencyCode: entity.currencyCode, Reference: i.reference, Note: i.note, CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName }), doc = await db.get('PartyPayments', id);
  const person = { type: i.partyType, id: i.partyId }, control = i.partyType === 'CUSTOMER' ? 'AR' : 'AP', money = t ? TENDER_ACCOUNT[t.kind] : 'OPENING', debitParty = i.type === 'PAYMENT' || (i.type === 'OPENING' && i.partyType === 'CUSTOMER');
  await post(db, { entityId: entity.id, storeId: i.storeId, date, sourceType: 'PartyPayment', sourceId: id, memo: `${doc.number} ${party.name}`, lines: debitParty ? [{ account: control, debit: amount, party: person }, { account: money, credit: amount }] : [{ account: money, debit: amount }, { account: control, credit: amount, party: person }] });
  if (t?.kind === 'CASH') await drawer(db, i.terminalId, i.storeId, i.type === 'RECEIPT' ? 'PAY_IN' : 'PAY_OUT', amount, doc.number);
  await db.audit('CREATE', 'PartyPayments', id, { after: i }); return { id, number: doc.number };
}
/** Cash that enters or leaves a till outside a sale must show in that till's shift, or its count would be off. */
async function drawer(db: Uow, terminalId: number | null | undefined, storeId: number | null | undefined, type: 'PAY_IN' | 'PAY_OUT', amount: Decimal, reason: string) {
  if (!terminalId) { if ((await getSettings(db)).pos.requireShift) throw rule('TERMINAL_REQUIRED', 'Choose the till this cash goes through, or use a bank method'); return; }
  const t = await db.get('Terminals', terminalId, 'Till'); await terminalOf(db, terminalId, storeId ?? t.storeId);
  const s = (await shiftFor(db, terminalId, true))!; await db.insert('CashMovements', { ShiftId: s.id, Type: type, Amount: amount, Reason: reason, ActorId: db.ctx.userId });
}
export async function voidPayment(db: Uow, id: number, reason: string) {
  requireBooks(db, 'finance.post'); const p = await db.get('PartyPayments', id, 'Payment');
  if (p.kind === 'CASH') throw rule('CASH_VOID', 'Cash already went through a till. Record the opposite movement instead.');
  await db.transition('PartyPayments', id, ['POSTED'], 'VOID', {}, reason); for (const e of await repo.entriesFor(db, ['PartyPayment'], id)) await reverse(db, e.id, `Void ${p.number}: ${reason}`); await db.audit('VOID', 'PartyPayments', id, { after: { reason } }); return { status: 'VOID' };
}

// Expenses ------------------------------------------------------------------------------------------------------------
export interface ExpenseInput { storeId: number; categoryId: number; supplierId?: number | null; employeeId?: number | null; payee?: string | null; date: string; description: string; amount: string; tax?: string; reference?: string | null; fileId?: number | null; method?: string | null; terminalId?: number | null }
export async function createExpense(db: Uow, i: ExpenseInput) {
  requirePerm(db.ctx, 'expenses.write', i.storeId); const { pack, entity, today: now } = await storeContext(db, i.storeId);
  if (i.date > now) throw rule('FUTURE_DATE', 'An expense cannot be dated in the future'); if (D(i.amount).lte(0)) throw rule('BAD_AMOUNT', 'Enter an amount above zero');
  if (i.method && !pack.tenders.some((t) => t.code === i.method)) throw rule('UNKNOWN_TENDER', `${i.method} is not accepted here`);
  if ((await db.get('ExpenseCategories', i.categoryId, 'Expense category')).status !== 'ACTIVE') throw rule('CATEGORY_INACTIVE', 'This category is no longer used');
  const total = D(i.amount).plus(i.tax ?? 0), id = await db.insert('Expenses', { Number: await db.nextNumber('EXP'), LegalEntityId: entity.id, StoreId: i.storeId, CategoryId: i.categoryId, SupplierId: i.supplierId, EmployeeId: i.employeeId, Payee: i.payee, ExpenseDate: i.date, Description: i.description, Amount: i.amount, Tax: i.tax ?? '0', Total: total, CurrencyCode: entity.currencyCode, Reference: i.reference, FileId: i.fileId, Method: i.method, TerminalId: i.terminalId, CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName });
  if (i.fileId) await claimFile(db, i.fileId, 'Expenses', id);
  await db.history('Expenses', id, null, 'PENDING'); await db.audit('CREATE', 'Expenses', id, { after: i, storeId: i.storeId });
  if (total.lte((await getSettings(db)).expenses.approvalAbove)) await approve(db, id, null); else await db.emit('expense.pending', { expenseId: id, storeId: i.storeId });
  return { id, status: (await db.get('Expenses', id)).status as string };
}
async function approve(db: Uow, id: number, by: number | null) {
  const x = await db.get('Expenses', id), { pack } = await storeContext(db, x.storeId), c = await db.get('ExpenseCategories', x.categoryId), account = (await repo.accountByCode(db, x.legalEntityId, c.accountCode))?.id ?? 'EXPENSE', tax = pack.inputTaxRecoverable ? D(x.tax) : D(0);
  await db.transition('Expenses', id, ['PENDING'], 'APPROVED', { ApprovedBy: by });
  await post(db, { entityId: x.legalEntityId, storeId: x.storeId, date: x.expenseDate, sourceType: 'Expense', sourceId: id, memo: `${x.number} ${x.description}`.slice(0, 300), lines: [{ account, debit: D(x.total).minus(tax) }, { account: 'INPUT_TAX', debit: tax }, { account: 'EXPENSE_PAYABLE', credit: x.total }] });
  if (x.method) await payExpense(db, id, { method: x.method, terminalId: x.terminalId });
}
export async function payExpense(db: Uow, id: number, i: { method: string; terminalId?: number | null; reference?: string | null }) {
  const x = await db.get('Expenses', id, 'Expense'), { pack, today: now } = await storeContext(db, x.storeId), t = pack.tenders.find((y) => y.code === i.method); if (!t) throw rule('UNKNOWN_TENDER', `${i.method} is not accepted here`);
  await db.transition('Expenses', id, ['APPROVED'], 'PAID', { Method: t.code, PaidAt: new Date(), Reference: i.reference });
  await post(db, { entityId: x.legalEntityId, storeId: x.storeId, date: now, sourceType: 'ExpensePayment', sourceId: id, memo: x.number, lines: [{ account: 'EXPENSE_PAYABLE', debit: x.total }, { account: TENDER_ACCOUNT[t.kind], credit: x.total }] });
  if (t.kind === 'CASH') await drawer(db, i.terminalId, x.storeId, 'PAY_OUT', D(x.total), x.number);
  await db.audit('PAY', 'Expenses', id, { after: { method: t.code }, storeId: x.storeId });
}
export async function actExpense(db: Uow, id: number, i: { action: 'approve' | 'reject' | 'pay' | 'void'; method?: string | null; terminalId?: number | null; reference?: string | null; note?: string | null }) {
  const x = await db.get('Expenses', id, 'Expense'); requirePerm(db.ctx, i.action === 'pay' ? 'expenses.write' : 'expenses.approve', x.storeId); if (i.terminalId) await terminalOf(db, i.terminalId, x.storeId);
  if (i.action === 'approve') { await approve(db, id, db.ctx.userId); await db.audit('APPROVE', 'Expenses', id, { storeId: x.storeId }); }
  else if (i.action === 'pay') { if (!i.method) throw badRequest('Choose how it was paid'); await payExpense(db, id, { method: i.method, terminalId: i.terminalId, reference: i.reference }); }
  else if (i.action === 'reject') { await db.transition('Expenses', id, ['PENDING'], 'REJECTED', { ApprovedBy: db.ctx.userId }, i.note); await db.audit('REJECT', 'Expenses', id, { after: { note: i.note }, storeId: x.storeId }); }
  else {
    if (!i.note) throw badRequest('Give a reason'); if (x.status === 'PAID' && x.method === 'CASH') throw rule('CASH_VOID', 'Cash already left a till. Record it coming back as a pay-in instead.');
    await db.transition('Expenses', id, ['APPROVED', 'PAID'], 'VOID', {}, i.note); for (const e of await repo.entriesFor(db, ['Expense', 'ExpensePayment'], id)) await reverse(db, e.id, `Void ${x.number}: ${i.note}`); await db.audit('VOID', 'Expenses', id, { after: { note: i.note }, storeId: x.storeId });
  }
  return { status: (await db.get('Expenses', id)).status };
}
export async function expense(db: Uow, id: number) { const x = await db.get('Expenses', id, 'Expense'); requirePerm(db.ctx, db.ctx.perms.has('expenses.approve') ? 'expenses.approve' : 'expenses.write', x.storeId); return { ...x, categoryName: (await db.get('ExpenseCategories', x.categoryId)).name, fileUrl: fileUrl(db.ctx.tenantId, x.fileId), history: await sales.history(db, 'Expenses', id) }; }

// Tax -----------------------------------------------------------------------------------------------------------------
/** Figures for a tax return. `matches` proves the documents, the tax records and the ledger all agree. */
export async function taxSummary(db: Uow, q: { entityId: number; from: string; to: string }) {
  requireBooks(db, 'finance.read'); const { entity, pack } = await entityContext(db, q.entityId), output = await repo.outputTax(db, q.entityId, q.from, q.to), t = (await repo.taxTotals(db, q.entityId, q.from, q.to))!, out = sum(output.map((r) => r.netTax)), input = pack.inputTaxRecoverable ? D(t.purchaseTax).minus(t.purchaseReturnTax).plus(t.expenseTax) : D(0);
  return { ...q, taxName: pack.taxName, taxId: { label: pack.taxId.label, value: entity.taxRegNo }, currency: entity.currencyCode, output, input: { recoverable: pack.inputTaxRecoverable, purchases: t.purchaseTax, purchaseReturns: t.purchaseReturnTax, expenses: t.expenseTax, total: input.toFixed(4) }, outputTotal: out.toFixed(4), payable: out.minus(input).toFixed(4), matches: out.eq(t.documentTax) && out.eq(t.ledgerOutput) };
}
export async function book(db: Uow, which: 'sales' | 'purchases', q: PageQuery & { entityId: number; from?: string; to?: string; kind?: string }) { requireBooks(db, 'finance.read'); await entityContext(db, q.entityId); return which === 'sales' ? repo.salesBook(db, q.entityId, q) : repo.purchaseBook(db, q.entityId, q); }
export async function saveRate(db: Uow, i: { fromCurrency: string; toCurrency: string; effectiveFrom: string; rate: string }) { if (i.fromCurrency === i.toCurrency) throw conflict('Choose two different currencies', 'SAME_CURRENCY'); const id = await db.insert('ExchangeRates', { FromCurrency: i.fromCurrency, ToCurrency: i.toCurrency, EffectiveFrom: i.effectiveFrom, Rate: i.rate }); await db.audit('CREATE', 'ExchangeRates', id, { after: i }); return { id }; }
