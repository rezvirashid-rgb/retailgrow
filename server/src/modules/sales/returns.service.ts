import { D, cumulativeShare, round, roundToIncrement, sum, amountInWords, documentHeader, type Decimal, type InvoiceDocument, type TaxComponent } from '@rf/shared';
import { can, requirePerm } from '../../shared/context';
import { badRequest, notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { nextTaxNumber, storeContext } from '../countries/countries.service';
import { post, type PostLine } from '../finance/posting.service';
import { varianceLines } from '../inventory/inventory.service';
import * as loyalty from '../marketing/loyalty.service';
import { activeWarehouse, moveStock, receiveCost } from '../inventory/stock.service';
import { getSettings } from '../settings/settings.service';
import * as repo from './sales.repo';
import { TENDER_ACCOUNT, recordTaxes } from './sales.service';
import { shiftFor, terminalOf } from './shifts.service';

export interface ReturnInput { lines: { saleLineId: number; quantity: string; condition: 'RESTOCK' | 'DAMAGED' | 'SCRAP' }[]; reason: string; refunds?: { method: string; amount: string; reference?: string | null }[]; terminalId?: number | null }
interface Plan { kind: string; code: string; label: string; amount: Decimal; paymentId: number | null; reference: string | null }

/** Works out the credit for the lines. Returning everything in any number of steps always adds up to the original invoice. */
function value(s: Row, lines: Row[], req: { saleLineId: number; quantity: string }[], dp: number) {
  const taken = new Map<number, Decimal>();
  const out = req.map((r) => {
    const l = lines.find((x) => x.id === r.saleLineId);
    if (!l) throw badRequest('A line does not belong to this invoice');
    const before = D(l.returnedQty).plus(taken.get(l.id) ?? 0), q = D(r.quantity);
    if (before.plus(q).gt(l.quantity)) throw rule('QUANTITY_EXCEEDED', `Only ${Number(D(l.quantity).minus(before))} of ${l.title} can still be returned`, { saleLineId: l.id, returnable: D(l.quantity).minus(before).toString() });
    taken.set(l.id, (taken.get(l.id) ?? D(0)).plus(q));
    const share = (v: string) => cumulativeShare(v, l.quantity, before, q, dp);
    const components: TaxComponent[] = (l.components as any[]).map((c) => ({ ...c, taxable: share(c.taxable), amount: share(c.amount) }));
    // Share the total, not net and tax separately: two rounded halves could refund a cent more than the item's price.
    const total = share(l.total), tax = sum(components.map((c) => c.amount));
    return { line: l, qty: q, taxable: total.minus(tax), tax, total, components };
  });
  const complete = lines.every((l) => D(l.returnedQty).plus(taken.get(l.id) ?? 0).gte(l.quantity));
  const exact = sum(out.map((x) => x.total));
  return { lines: out, exact, complete, remainder: D(s.total).minus(s.returnedTotal) };
}
/** Refunds go back the way the money came: unpaid credit first, then each original payment. */
async function defaultPlan(db: Uow, s: Row, total: Decimal): Promise<Plan[]> {
  const plan: Plan[] = []; let left = total;
  const take = (max: Decimal, p: Omit<Plan, 'amount'>) => { const a = left.lt(max) ? left : max; if (a.gt(0)) { plan.push({ ...p, amount: a }); left = left.minus(a); } };
  const paid = (await repo.payments(db, s.id)).filter((p) => p.status === 'CAPTURED');
  take(D(s.total).minus(sum(paid.map((p) => p.amount))).minus(await repo.creditRefunded(db, s.id)), { kind: 'CREDIT', code: 'CREDIT', label: 'Customer account', paymentId: null, reference: null });
  for (const p of paid) take(D(p.amount).minus(p.refundedAmount), { kind: p.kind, code: p.tenderCode, label: p.tenderCode, paymentId: p.id, reference: null });
  if (left.gt(0)) plan.push({ kind: 'CASH', code: 'CASH', label: 'Cash', paymentId: null, reference: null, amount: left });
  return plan;
}
export async function preview(db: Uow, saleId: number, req: Pick<ReturnInput, 'lines' | 'refunds'>) {
  const s = await db.get('Sales', saleId, 'Sale'); requirePerm(db.ctx, 'returns.create', s.storeId);
  const e = await evaluate(db, s, req);
  return { total: e.total.toFixed(4), tax: sum(e.v.lines.map((l) => l.tax)).toFixed(4), roundOff: e.roundOff.toFixed(4), refunds: e.plan.map((p) => ({ method: p.code, kind: p.kind, amount: p.amount.toFixed(4) })), needsApproval: can(db.ctx, 'returns.approve', s.storeId) ? [] : e.reasons, currency: s.snapshot.currency };
}
async function evaluate(db: Uow, s: Row, req: Pick<ReturnInput, 'lines' | 'refunds'>) {
  const ctx = await storeContext(db, s.storeId), { pack } = ctx, dp = pack.currency.decimals, cfg = (await getSettings(db)).returns;
  const v = value(s, await repo.saleLines(db, s.id), req.lines, dp);
  const original = await defaultPlan(db, s, v.exact), cashOnly = (req.refunds ?? original.map((p) => ({ method: p.code }))).every((r) => pack.tenders.find((t) => t.code === r.method)?.kind === 'CASH');
  const rounding = pack.cashRounding.applies === 'ALL' || (pack.cashRounding.applies === 'CASH' && cashOnly);
  let total = v.complete ? v.remainder : rounding ? roundToIncrement(v.exact, pack.cashRounding.increment) : v.exact;
  if (total.gt(v.remainder)) total = v.remainder;
  let plan = await defaultPlan(db, s, total), changed = false;
  if (req.refunds?.length) {
    const wanted: Plan[] = [];
    for (const r of req.refunds) {
      if (D(r.amount).lte(0)) continue;
      const t = r.method === 'CREDIT' ? { code: 'CREDIT', label: 'Customer account', kind: 'CREDIT' } : r.method === 'POINTS' ? loyalty.POINTS : pack.tenders.find((x) => x.code === r.method);
      if (!t) throw rule('UNKNOWN_TENDER', `${r.method} is not accepted here`);
      if (t.kind === 'CREDIT' && !s.customerId) throw rule('CUSTOMER_REQUIRED', 'Only a named customer can be refunded to their account');
      wanted.push({ kind: t.kind, code: t.code, label: t.label, amount: D(r.amount), paymentId: null, reference: r.reference ?? null });
    }
    if (!sum(wanted.map((w) => w.amount)).eq(total)) throw rule('REFUND_MISMATCH', `Refunds must add up to ${total.toFixed(dp)}`, { total: total.toFixed(4) });
    // Money for unpaid credit was never received, so that part can only reduce what the customer owes.
    const owed = sum(plan.filter((p) => p.kind === 'CREDIT').map((p) => p.amount));
    if (sum(wanted.filter((w) => w.kind === 'CREDIT').map((w) => w.amount)).lt(owed)) throw rule('CREDIT_FIRST', `${owed.toFixed(dp)} of this sale was on credit and must go back to the customer’s account`);
    // Points are given back as points: never turned into cash, and never handed out in place of it.
    const points = (x: Plan[]) => sum(x.filter((p) => p.kind === 'POINTS').map((p) => p.amount));
    if (!points(wanted).eq(points(plan))) throw rule('POINTS_FIRST', points(plan).gt(0) ? `${points(plan).toFixed(dp)} of this sale was paid with points and must go back as points` : 'This sale was not paid with points');
    const shape = (x: Plan[]) => JSON.stringify([...x.reduce((m, p) => m.set(p.code, (m.get(p.code) ?? D(0)).plus(p.amount)), new Map<string, Decimal>())].sort());
    changed = shape(wanted) !== shape(plan);
    if (changed) { plan = wanted; } else plan = plan.map((p) => ({ ...p, reference: wanted.find((w) => w.code === p.code)?.reference ?? null }));
  }
  const reasons: string[] = [];
  if (v.lines.some((l) => !l.line.returnUntil || l.line.returnUntil < ctx.today)) reasons.push('The return window has passed');
  if (total.gt(cfg.approvalAbove)) reasons.push(`Refunds above ${pack.currency.symbol} ${cfg.approvalAbove} need approval`);
  if (cfg.cashNeedsApproval && plan.some((p) => p.kind === 'CASH')) reasons.push('Cash refunds need approval');
  if (changed) reasons.push('The refund method differs from the original payment');
  return { ctx, v, total, roundOff: total.minus(v.exact), plan, reasons };
}
/** Completes at once when policy allows it or an approver is present. Otherwise it waits for a manager and nothing moves. */
export async function createReturn(db: Uow, saleId: number, i: ReturnInput, approver: { id: number; name: string } | null) {
  const s = await repo.lockSale(db, saleId); if (!s) throw notFound('Sale');
  requirePerm(db.ctx, 'returns.create', s.storeId);
  const e = await evaluate(db, s, i), ok = !e.reasons.length || !!approver || can(db.ctx, 'returns.approve', s.storeId);
  const id = await db.insert('Returns', { RequestNo: await db.nextNumber('RET'), SaleId: s.id, LegalEntityId: s.legalEntityId, StoreId: s.storeId, CustomerId: s.customerId, Reason: i.reason, CurrencyCode: s.currencyCode, Total: e.total, RefundPlanJson: JSON.stringify(i.refunds ?? []), CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName });
  await db.insertMany('ReturnLines', e.v.lines.map((l, n) => ({ ReturnId: id, SaleLineId: l.line.id, VariantId: l.line.variantId, Quantity: l.qty, Condition: i.lines[n].condition, Taxable: l.taxable, Tax: l.tax, Total: l.total })));
  await db.audit('CREATE', 'Returns', id, { after: { sale: s.number, total: e.total, reason: i.reason, needsApproval: e.reasons, approvedBy: approver?.name }, storeId: s.storeId });
  if (!ok) { await db.emit('return.pending', { returnId: id, storeId: s.storeId }); return { id, status: 'PENDING', needsApproval: e.reasons, total: e.total.toFixed(4) }; }
  return complete(db, id, i.terminalId ?? null, approver?.id ?? (e.reasons.length ? db.ctx.userId : null));
}
export async function decide(db: Uow, id: number, i: { approve: boolean; terminalId?: number | null; note?: string | null }) {
  const r = await db.get('Returns', id, 'Return'); requirePerm(db.ctx, 'returns.approve', r.storeId);
  if (!i.approve) { await db.transition('Returns', id, ['PENDING'], 'REJECTED', { ApprovedBy: db.ctx.userId }, i.note); await db.audit('REJECT', 'Returns', id, { storeId: r.storeId, after: { note: i.note } }); return { id, status: 'REJECTED' }; }
  return complete(db, id, i.terminalId ?? null, db.ctx.userId);
}
async function complete(db: Uow, id: number, terminalId: number | null, approvedBy: number | null) {
  const r = await db.get('Returns', id), s = (await repo.lockSale(db, r.saleId))!, asked = await repo.returnLines(db, id);
  const e = await evaluate(db, s, { lines: asked.map((l) => ({ saleLineId: l.saleLineId, quantity: l.quantity, condition: l.condition })), refunds: r.refundPlan.length ? r.refundPlan : undefined }), { ctx, v, plan, total } = e, { pack, entity, store } = ctx, dp = pack.currency.decimals;
  const terminal = terminalId ? await terminalOf(db, terminalId, s.storeId) : null;
  const shift = await shiftFor(db, terminalId, plan.some((p) => p.kind === 'CASH') && (await getSettings(db)).pos.requireShift);
  const { number, fiscalYear } = await nextTaxNumber(db, ctx, 'CREDIT_NOTE', `C${store.code}`, ctx.today);
  for (const l of v.lines) if (!await repo.takeReturned(db, l.line.id, l.qty)) throw rule('QUANTITY_EXCEEDED', `${l.line.title} was already returned`);
  const w = await activeWarehouse(db, s.warehouseId), gl: PostLine[] = [], src = { reason: 'RETURN', type: 'Return', id }; let cost = D(0);
  for (const [n, l] of v.lines.map((x, k) => [k, x] as const).sort((a, b) => a[1].line.variantId - b[1].line.variantId)) {
    const c = round(D(l.line.unitCost).times(l.qty), 4), condition = asked[n].condition; cost = cost.plus(c);
    if (l.line.trackStock && condition !== 'SCRAP') {
      const rc = await receiveCost(db, entity.id, l.line.variantId, l.qty, l.line.unitCost);
      await moveStock(db, src, [{ warehouseId: w.id, variantId: l.line.variantId, bucket: condition === 'DAMAGED' ? 'DAMAGED' : 'ONHAND', qty: l.qty, unitCost: l.line.unitCost }]);
      gl.push({ account: 'INVENTORY', debit: rc.value }, { account: 'COGS', credit: rc.value }, ...varianceLines(rc.variance));
    } else gl.push({ account: 'STOCK_ADJUSTMENT', debit: c }, { account: 'COGS', credit: c });
    await db.update('ReturnLines', asked[n].id, { Taxable: l.taxable, Tax: l.tax, Total: l.total, Cost: c, ComponentsJson: JSON.stringify(l.components) });
  }
  const taxable = sum(v.lines.map((l) => l.taxable)), tax = sum(v.lines.map((l) => l.tax));
  gl.push({ account: 'SALES_RETURNS', debit: taxable }, { account: 'OUTPUT_TAX', debit: tax }, { account: 'ROUNDING', debit: e.roundOff }, ...plan.map((p): PostLine => ({ account: TENDER_ACCOUNT[p.kind], credit: p.amount, party: p.kind === 'CREDIT' ? { type: 'CUSTOMER', id: s.customerId } : null })));
  const paidPoints = (await repo.payments(db, s.id)).find((p) => p.kind === 'POINTS' && p.status === 'CAPTURED');
  gl.push(...await loyalty.onReturn(db, s, id, { before: D(s.returnedTotal), now: total, pointsRefund: sum(plan.filter((p) => p.kind === 'POINTS').map((p) => p.amount)), pointsPaid: D(paidPoints?.amount ?? 0), pointsRefundedBefore: D(paidPoints?.refundedAmount ?? 0) }));
  await post(db, { entityId: entity.id, storeId: s.storeId, date: ctx.today, sourceType: 'Return', sourceId: id, memo: `${number} for ${s.number}`, lines: gl });
  await recordTaxes(db, { entityId: entity.id, storeId: s.storeId, docType: 'RETURN', docId: id, date: ctx.today }, v.lines.map((l) => ({ taxCode: l.line.taxCode, components: l.components })), -1);
  // When the method changed, still mark the original payments as refunded so they cannot be refunded twice.
  for (const p of (await defaultPlan(db, s, total)).filter((x) => x.paymentId)) await repo.addRefunded(db, p.paymentId!, p.amount);
  for (const p of plan) await db.insert('Refunds', { StoreId: s.storeId, ReturnId: id, ShiftId: p.kind === 'CASH' ? shift?.id : shift?.id ?? null, PaymentId: p.paymentId, TenderCode: p.code, Kind: p.kind, Amount: p.amount, Reference: p.reference, ActorId: db.ctx.userId });
  await repo.addReturnedTotal(db, s.id, total);
  const m = (x: Decimal) => x.toFixed(dp), summary = new Map<string, { label: string; rate: string; taxable: Decimal; amount: Decimal }>();
  for (const l of v.lines) for (const c of l.components) { const k = `${c.label}|${c.rate}`, cur = summary.get(k) ?? { label: c.label, rate: c.rate, taxable: D(0), amount: D(0) }; summary.set(k, { ...cur, taxable: cur.taxable.plus(c.taxable), amount: cur.amount.plus(c.amount) }); }
  const doc: InvoiceDocument = { kind: 'CREDIT_NOTE', number, originalNumber: s.number, originalDate: s.businessDate, reason: r.reason, ...documentHeader(ctx, { at: new Date(), fiscalYear, terminal, cashier: db.ctx.userName }), buyer: s.snapshot.buyer,
    lines: v.lines.map((l, n) => ({ sn: n + 1, sku: l.line.sku, description: [l.line.title, l.line.variantName].filter(Boolean).join(' – '), hsCode: l.line.hsCode, unit: l.line.unit, quantity: String(Number(l.qty)), unitPrice: D(l.line.unitPrice).toFixed(dp), discount: m(round(D(l.line.lineDiscount).plus(l.line.orderDiscount).times(l.qty).div(l.line.quantity), dp)), taxable: m(l.taxable), taxRate: l.components.map((c) => Number(c.rate)).join(' + ') || '0', tax: m(l.tax), total: m(l.total) })),
    offers: [], subtotal: m(v.exact), discount: m(D(0)), taxable: m(taxable), tax: m(tax), roundOff: m(e.roundOff), total: m(total), taxSummary: [...summary.values()].map((t) => ({ label: t.label, rate: t.rate, taxable: m(t.taxable), amount: m(t.amount) })), payments: plan.map((p) => ({ label: p.label, amount: m(p.amount), reference: p.reference })), paid: m(total), change: m(D(0)), credit: m(D(0)),
    amountInWords: pack.invoice.showAmountInWords ? amountInWords(total, pack.currency.major, pack.currency.minor, pack.currency) : null, note: null };
  await db.transition('Returns', id, ['PENDING'], 'COMPLETED', { Number: number, BusinessDate: ctx.today, CompletedAt: new Date(), FiscalYear: fiscalYear, ShiftId: shift?.id ?? null, Taxable: taxable, Tax: tax, RoundOff: e.roundOff, Total: total, CostTotal: cost, SnapshotJson: JSON.stringify(doc), ApprovedBy: approvedBy });
  await db.audit('COMPLETE', 'Returns', id, { after: { number, total, refunds: plan.map((p) => ({ method: p.code, amount: p.amount })) }, storeId: s.storeId });
  await db.emit('return.completed', { returnId: id, saleId: s.id, customerId: s.customerId });
  return { id, status: 'COMPLETED', number, total: total.toFixed(4), refunds: plan.map((p) => ({ method: p.code, amount: p.amount.toFixed(4) })) };
}
export async function returnDetail(db: Uow, id: number) {
  const r = await db.get('Returns', id, 'Return'); requirePerm(db.ctx, can(db.ctx, 'sales.read') ? 'sales.read' : 'returns.create', r.storeId);
  const { snapshot, ...rest } = r, s = await db.get('Sales', r.saleId);
  return { ...rest, saleNumber: s.number, currency: s.snapshot.currency, lines: (await repo.returnLines(db, id)).map(({ cost, ...l }) => (can(db.ctx, 'pricing.cost') ? { ...l, cost } : l)), refunds: await repo.refunds(db, id), history: await repo.history(db, 'Returns', id), document: snapshot };
}
