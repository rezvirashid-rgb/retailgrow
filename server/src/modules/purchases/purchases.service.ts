import { D, addDays, round, sum, type Decimal } from '@rf/shared';
import { can, requirePerm } from '../../shared/context';
import { decrypt, encrypt } from '../../shared/crypto';
import { badRequest, notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { nextTaxNumber, storeContext } from '../countries/countries.service';
import { fileUrl } from '../files/files.service';
import { post, type PostLine } from '../finance/posting.service';
import { varianceLines } from '../inventory/inventory.service';
import { activeWarehouse, averageCosts, moveStock, receiveCost } from '../inventory/stock.service';
import * as sales from '../sales/sales.repo';
import { getSettings } from '../settings/settings.service';
import * as repo from './purchases.repo';

// Suppliers -----------------------------------------------------------------------------------------------------------
export interface Bank { bankName: string; accountName: string; accountNumber: string; branch?: string | null; routing?: string | null }
const aad = (db: Uow) => `supplier-bank:${db.ctx.tenantId}`;
const columns = (i: any) => ({ Name: i.name, ContactName: i.contactName, Phone: i.phone, Email: i.email, Address: i.address, CountryCode: i.countryCode, TaxRegNo: i.taxRegNo, PaymentTermsDays: i.paymentTermsDays, LeadTimeDays: i.leadTimeDays, Notes: i.notes, Status: i.status });
export async function saveSupplier(db: Uow, id: number | null, i: any) {
  if (i.bank !== undefined) requirePerm(db.ctx, 'suppliers.bank');
  const bank = i.bank === undefined ? {} : { BankEnc: i.bank ? encrypt(JSON.stringify(i.bank), aad(db)) : null };
  if (id) { const cur = await db.get('Suppliers', id, 'Supplier'); await db.update('Suppliers', id, { ...columns(i), ...bank }, i.rowVer); await db.audit('UPDATE', 'Suppliers', id, { before: cur, after: i }); return { id }; }
  id = await db.insert('Suppliers', { ...columns(i), ...bank, Code: await db.nextNumber('SUP') });
  await db.audit('CREATE', 'Suppliers', id, { after: i });
  return { id };
}
export async function supplier(db: Uow, id: number) {
  const { bankEnc, ...s } = await db.get('Suppliers', id, 'Supplier'), may = can(db.ctx, 'suppliers.bank');
  if (may && bankEnc) await db.audit('VIEW_BANK', 'Suppliers', id);
  return { ...s, hasBank: !!bankEnc, bank: may && bankEnc ? JSON.parse(decrypt(bankEnc, aad(db))) as Bank : null, balances: await repo.payable(db, id), files: (await repo.files(db, 'Suppliers', id)).map((f) => ({ ...f, url: fileUrl(db.ctx.tenantId, f.id) })) };
}
export async function attach(db: Uow, table: 'Suppliers', id: number, fileId: number) { await db.get(table, id, 'Supplier'); if (!await repo.claimFile(db, fileId, table, id)) throw notFound('File'); }

// Purchase orders -----------------------------------------------------------------------------------------------------
export interface PoLine { variantId: number; quantity: string; unitCost: string; taxRate?: string }
export async function saveOrder(db: Uow, id: number | null, i: { warehouseId: number; supplierId: number; supplierRef?: string | null; expectedAt?: string | null; note?: string | null; lines: PoLine[]; rowVer?: string | null }) {
  const w = await activeWarehouse(db, i.warehouseId); requirePerm(db.ctx, 'purchases.write', w.storeId);
  const { pack, entity } = await storeContext(db, w.storeId), s = await db.get('Suppliers', i.supplierId, 'Supplier');
  if (s.status !== 'ACTIVE') throw rule('SUPPLIER_INACTIVE', `${s.name} is not active`);
  if (new Set(i.lines.map((l) => l.variantId)).size !== i.lines.length) throw badRequest('An item appears twice. Combine the quantities.');
  const known = await repo.trackable(db, i.lines.map((l) => l.variantId));
  if (known.length !== i.lines.length) throw notFound('Product'); if (known.some((k) => !k.trackStock)) throw rule('NOT_STOCKED', `${known.find((k) => !k.trackStock)!.title} does not track stock, so it cannot be received`);
  const dp = pack.currency.decimals, sub = sum(i.lines.map((l) => round(D(l.quantity).times(l.unitCost), dp))), tax = sum(i.lines.map((l) => round(D(l.quantity).times(l.unitCost).times(l.taxRate ?? 0).div(100), dp)));
  const head = { LegalEntityId: entity.id, StoreId: w.storeId, WarehouseId: w.id, SupplierId: s.id, SupplierRef: i.supplierRef, ExpectedAt: i.expectedAt, CurrencyCode: pack.currency.code, Subtotal: sub, Tax: tax, Total: sub.plus(tax), Note: i.note };
  if (id) {
    const cur = await repo.lockOrder(db, id); if (!cur) throw notFound('Purchase order');
    requirePerm(db.ctx, 'purchases.write', cur.storeId);
    if (cur.status !== 'DRAFT') throw rule('PO_LOCKED', 'Only a draft can be edited');
    await db.update('PurchaseOrders', id, head, i.rowVer); await repo.dropLines(db, id);
  } else { id = await db.insert('PurchaseOrders', { ...head, Number: await db.nextNumber('PO'), CreatedBy: db.ctx.userId }); await db.history('PurchaseOrders', id, null, 'DRAFT'); }
  await db.insertMany('PurchaseOrderLines', i.lines.map((l) => ({ PurchaseOrderId: id, VariantId: l.variantId, Quantity: l.quantity, UnitCost: l.unitCost, TaxRate: l.taxRate ?? '0' })));
  await db.audit('SAVE', 'PurchaseOrders', id, { after: { total: sub.plus(tax), lines: i.lines.length }, storeId: w.storeId });
  return { id };
}
export async function actOrder(db: Uow, id: number, action: 'submit' | 'approve' | 'reject' | 'send' | 'close' | 'cancel', note?: string | null) {
  const o = await repo.lockOrder(db, id); if (!o) throw notFound('Purchase order');
  requirePerm(db.ctx, action === 'approve' || action === 'reject' ? 'purchases.approve' : 'purchases.write', o.storeId);
  const go = async (from: string[], to: string, extra = {}) => { await db.transition('PurchaseOrders', id, from, to, extra, note); await db.audit(action.toUpperCase(), 'PurchaseOrders', id, { storeId: o.storeId, after: { note } }); };
  if (action === 'submit') {
    const auto = D(o.total).lte((await getSettings(db)).purchasing.approvalAbove);
    await go(['DRAFT'], auto ? 'APPROVED' : 'PENDING', auto ? { ApprovedAt: new Date() } : {});
    if (!auto) await db.emit('po.pending', { orderId: id, storeId: o.storeId });
  } else if (action === 'approve') await go(['PENDING'], 'APPROVED', { ApprovedBy: db.ctx.userId, ApprovedAt: new Date() });
  else if (action === 'reject') await go(['PENDING'], 'DRAFT');
  else if (action === 'send') await go(['APPROVED'], 'SENT', { SentAt: new Date() });
  else if (action === 'close') await go(['PARTIAL', 'RECEIVED'], 'CLOSED');
  else await go(['DRAFT', 'PENDING', 'APPROVED', 'SENT'], 'CANCELLED');
  return { status: (await db.get('PurchaseOrders', id)).status };
}
export async function order(db: Uow, id: number) {
  const o = await db.get('PurchaseOrders', id, 'Purchase order'); requirePerm(db.ctx, 'purchases.read', o.storeId);
  const s = await db.get('Suppliers', o.supplierId), w = await db.get('Warehouses', o.warehouseId), { pack, entity, store } = await storeContext(db, o.storeId);
  return { ...o, currency: pack.currency, supplier: { id: s.id, code: s.code, name: s.name, contactName: s.contactName, phone: s.phone, email: s.email, address: s.address, taxRegNo: s.taxRegNo }, buyer: { name: entity.name, address: entity.address, taxRegNo: entity.taxRegNo, taxIdLabel: pack.taxId.label, storeName: store.name }, warehouseName: w.name, warehouseAddress: w.address, lines: await repo.lines(db, id), received: await repo.orderGrnLines(db, id), history: await sales.history(db, 'PurchaseOrders', id) };
}

// Goods receipt -------------------------------------------------------------------------------------------------------
export async function receive(db: Uow, i: { purchaseOrderId: number; supplierDocRef?: string | null; note?: string | null; lines: { poLineId: number; accepted: string; damaged?: string; rejected?: string; note?: string | null }[] }) {
  const o = await repo.lockOrder(db, i.purchaseOrderId); if (!o) throw notFound('Purchase order');
  requirePerm(db.ctx, 'purchases.receive', o.storeId);
  if (!['APPROVED', 'SENT', 'PARTIAL'].includes(o.status)) throw rule('PO_NOT_OPEN', `This order is ${o.status.toLowerCase()} and cannot be received`);
  const w = await activeWarehouse(db, o.warehouseId), { pack, today } = await storeContext(db, o.storeId), over = (await getSettings(db)).purchasing.overReceiptPct, all = await repo.lines(db, o.id);
  const rows = i.lines.map((l) => { const p = all.find((x) => x.id === l.poLineId); if (!p) throw badRequest('A line does not belong to this order'); const accepted = D(l.accepted), damaged = D(l.damaged ?? 0), rejected = D(l.rejected ?? 0); return { l, p, accepted, damaged, rejected, kept: accepted.plus(damaged) }; }).filter((r) => r.kept.plus(r.rejected).gt(0)).sort((a, b) => a.p.variantId - b.p.variantId);
  if (!rows.length) throw badRequest('Enter what was received');
  if (new Set(rows.map((r) => r.p.id)).size !== rows.length) throw badRequest('A line appears twice');
  // Tax that cannot be reclaimed is part of what the goods cost.
  const cost = (p: Row) => (pack.inputTaxRecoverable ? D(p.unitCost) : round(D(p.unitCost).times(D(p.taxRate).div(100).plus(1)), 4));
  const id = await db.insert('Grns', { Number: await db.nextNumber('GRN'), PurchaseOrderId: o.id, LegalEntityId: o.legalEntityId, StoreId: o.storeId, WarehouseId: w.id, SupplierId: o.supplierId, SupplierDocRef: i.supplierDocRef, BusinessDate: today, Note: i.note, ReceivedBy: db.ctx.userId, ReceivedByName: db.ctx.userName });
  const gl: PostLine[] = []; let total = D(0);
  for (const r of rows) {
    if (r.kept.gt(0)) {
      if (!await repo.receive(db, r.p.id, r.kept, over)) throw rule('OVER_RECEIPT', `${r.p.title}: only ${Number(D(r.p.quantity).minus(r.p.receivedQty))} still expected`, { poLineId: r.p.id });
      const c = await receiveCost(db, o.legalEntityId, r.p.variantId, r.kept, cost(r.p)); total = total.plus(c.value);
      await moveStock(db, { reason: 'GRN', type: 'Grn', id }, [{ warehouseId: w.id, variantId: r.p.variantId, bucket: 'ONHAND', qty: r.accepted, unitCost: cost(r.p) }, { warehouseId: w.id, variantId: r.p.variantId, bucket: 'DAMAGED', qty: r.damaged, unitCost: cost(r.p) }]);
      gl.push({ account: 'INVENTORY', debit: c.value }, { account: 'GRNI', credit: c.value }, ...varianceLines(c.variance));
    }
    await db.insert('GrnLines', { GrnId: id, PoLineId: r.p.id, VariantId: r.p.variantId, ReceivedQty: r.kept.plus(r.rejected), AcceptedQty: r.accepted, DamagedQty: r.damaged, RejectedQty: r.rejected, UnitCost: cost(r.p), Note: r.l.note });
  }
  await db.update('Grns', id, { Value: total });
  await post(db, { entityId: o.legalEntityId, storeId: o.storeId, date: today, sourceType: 'Grn', sourceId: id, memo: o.number, lines: gl });
  const done = (await repo.lines(db, o.id)).every((l) => D(l.receivedQty).gte(l.quantity)), next = done ? 'RECEIVED' : 'PARTIAL';
  if (o.status !== next && rows.some((r) => r.kept.gt(0))) await db.transition('PurchaseOrders', o.id, ['APPROVED', 'SENT', 'PARTIAL'], next);
  const g = await db.get('Grns', id);
  await db.audit('CREATE', 'Grns', id, { after: { number: g.number, order: o.number, value: total }, storeId: o.storeId }); await db.emit('grn.received', { grnId: id, orderId: o.id });
  return { id, number: g.number, orderStatus: next };
}
export async function grn(db: Uow, id: number) { const g = await db.get('Grns', id, 'GRN'); requirePerm(db.ctx, 'purchases.read', g.storeId); const o = await db.get('PurchaseOrders', g.purchaseOrderId), s = await db.get('Suppliers', g.supplierId); return { ...g, currencyCode: o.currencyCode, orderNumber: o.number, supplierName: s.name, lines: await repo.grnLines(db, id) }; }

// Three-way match -----------------------------------------------------------------------------------------------------
/** Compares the supplier's invoice with what was ordered and what arrived. Anything outside tolerance is held for approval. */
export async function enterInvoice(db: Uow, i: { purchaseOrderId: number; supplierInvoiceNo: string; invoiceDate: string; dueDate?: string | null; fileId?: number | null; lines: { grnLineId: number; quantity: string; unitCost: string; tax: string }[] }) {
  const o = await repo.lockOrder(db, i.purchaseOrderId); if (!o) throw notFound('Purchase order');
  requirePerm(db.ctx, 'purchases.invoice', o.storeId);
  const { pack } = await storeContext(db, o.storeId), dp = pack.currency.decimals, tol = (await getSettings(db)).purchasing.matchTolerancePct, got = new Map((await repo.orderGrnLines(db, o.id)).map((g) => [g.id, g])), issues: { grnLineId: number; issue: string }[] = [];
  if (new Set(i.lines.map((l) => l.grnLineId)).size !== i.lines.length) throw badRequest('A receipt line appears twice');
  const rows = i.lines.map((l) => {
    const g = got.get(l.grnLineId); if (!g) throw badRequest('A line does not belong to a receipt of this order');
    const q = D(l.quantity), sub = round(q.times(l.unitCost), dp), expectedTax = round(sub.times(g.taxRate).div(100), dp);
    if (q.gt(g.toInvoice)) issues.push({ grnLineId: g.id, issue: `${g.title}: billed ${Number(q)}, but only ${Number(g.toInvoice)} received and not yet billed` });
    if (D(l.unitCost).minus(g.orderedCost).abs().gt(D(g.orderedCost).times(tol).div(100))) issues.push({ grnLineId: g.id, issue: `${g.title}: billed at ${Number(l.unitCost)}, ordered at ${Number(g.orderedCost)}` });
    if (D(l.tax).minus(expectedTax).abs().gt(sub.times(tol).div(100).plus('0.05'))) issues.push({ grnLineId: g.id, issue: `${g.title}: tax ${Number(l.tax)}, expected ${Number(expectedTax)}` });
    return { GrnLineId: g.id, Quantity: q, UnitCost: l.unitCost, Subtotal: sub, Tax: D(l.tax) };
  });
  const s = await db.get('Suppliers', o.supplierId), sub = sum(rows.map((r) => r.Subtotal)), tax = sum(rows.map((r) => r.Tax));
  if (i.fileId) await db.get('Files', i.fileId, 'File');
  const id = await db.insert('SupplierInvoices', { Number: await db.nextNumber('BILL'), SupplierInvoiceNo: i.supplierInvoiceNo, SupplierId: s.id, PurchaseOrderId: o.id, LegalEntityId: o.legalEntityId, StoreId: o.storeId, InvoiceDate: i.invoiceDate, DueDate: i.dueDate ?? addDays(i.invoiceDate, s.paymentTermsDays), Subtotal: sub, Tax: tax, Total: sub.plus(tax), CurrencyCode: o.currencyCode, MatchJson: JSON.stringify(issues), FileId: i.fileId, CreatedBy: db.ctx.userId });
  await db.insertMany('SupplierInvoiceLines', rows.map((r) => ({ SupplierInvoiceId: id, ...r })));
  await db.audit('CREATE', 'SupplierInvoices', id, { after: { invoice: i.supplierInvoiceNo, total: sub.plus(tax), issues }, storeId: o.storeId });
  if (!issues.length) await postInvoice(db, id); else await db.emit('bill.held', { invoiceId: id, storeId: o.storeId });
  return { id, status: issues.length ? 'HELD' : 'POSTED', issues };
}
export async function decideInvoice(db: Uow, id: number, approve: boolean, note?: string | null) {
  const v = await db.get('SupplierInvoices', id, 'Supplier invoice'); requirePerm(db.ctx, 'purchases.approve', v.storeId);
  if (!approve) { await db.transition('SupplierInvoices', id, ['HELD'], 'REJECTED', { ApprovedBy: db.ctx.userId }, note); await db.audit('REJECT', 'SupplierInvoices', id, { after: { note }, storeId: v.storeId }); return { status: 'REJECTED' }; }
  await postInvoice(db, id); return { status: 'POSTED' };
}
async function postInvoice(db: Uow, id: number) {
  await db.transition('SupplierInvoices', id, ['HELD'], 'POSTED', { ApprovedBy: db.ctx.userId });
  const v = await db.get('SupplierInvoices', id), { pack, today } = await storeContext(db, v.storeId), lines = await repo.invoiceLines(db, id);
  await repo.lockGrnLines(db, lines.map((l) => l.grnLineId));
  const open = new Map((await repo.orderGrnLines(db, v.purchaseOrderId)).map((g) => [g.id, g])); let accrued = D(0);
  for (const l of lines) {
    // Quantity can never be approved beyond what arrived: there would be nothing behind the debt.
    if (D(l.quantity).gt(open.get(l.grnLineId)!.toInvoice)) throw rule('NOT_RECEIVED', `${l.title}: only ${Number(open.get(l.grnLineId)!.toInvoice)} received and not yet billed. Reject this invoice and ask for a corrected one.`);
    accrued = accrued.plus(round(D(l.quantity).times(l.grnCost), 4)); await repo.bumpGrnLine(db, l.grnLineId, { invoiced: D(l.quantity) });
  }
  const tax = pack.inputTaxRecoverable ? D(v.tax) : D(0);
  await post(db, { entityId: v.legalEntityId, storeId: v.storeId, date: v.invoiceDate > today ? today : v.invoiceDate, shiftIfClosed: true, sourceType: 'SupplierInvoice', sourceId: id, memo: v.supplierInvoiceNo, lines: [{ account: 'GRNI', debit: accrued }, { account: 'INPUT_TAX', debit: tax }, { account: 'PRICE_VARIANCE', debit: D(v.total).minus(accrued).minus(tax) }, { account: 'AP', credit: v.total, party: { type: 'SUPPLIER', id: v.supplierId } }] });
  await db.audit('POST', 'SupplierInvoices', id, { storeId: v.storeId });
}
export async function invoice(db: Uow, id: number) { const v = await db.get('SupplierInvoices', id, 'Supplier invoice'); requirePerm(db.ctx, 'purchases.read', v.storeId); return { ...v, fileUrl: fileUrl(db.ctx.tenantId, v.fileId), supplierName: (await db.get('Suppliers', v.supplierId)).name, orderNumber: (await db.get('PurchaseOrders', v.purchaseOrderId)).number, lines: await repo.invoiceLines(db, id) }; }

// Purchase returns ----------------------------------------------------------------------------------------------------
/** Goods sent back. Units not billed yet cancel the accrual; units already billed become a debit note against the supplier. */
export async function returnGoods(db: Uow, i: { grnId: number; reason: string; supplierRef?: string | null; lines: { grnLineId: number; quantity: string; bucket: 'ONHAND' | 'DAMAGED' }[] }) {
  const g = await db.get('Grns', i.grnId, 'GRN'); requirePerm(db.ctx, 'purchases.write', g.storeId);
  await repo.lockGrnLines(db, i.lines.map((l) => l.grnLineId));
  const ctx = await storeContext(db, g.storeId), { pack, today } = ctx, dp = pack.currency.decimals, have = new Map((await repo.grnLines(db, g.id)).map((l) => [l.id, l])), used = new Map<number, Decimal>(), costs = await averageCosts(db, g.legalEntityId, [...have.values()].map((l) => l.variantId));
  const id = await db.insert('PurchaseReturns', { Number: await db.nextNumber('PRT'), GrnId: g.id, SupplierId: g.supplierId, LegalEntityId: g.legalEntityId, StoreId: g.storeId, WarehouseId: g.warehouseId, Reason: i.reason, SupplierRef: i.supplierRef, BusinessDate: today, CurrencyCode: pack.currency.code, CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName });
  let goods = D(0), accrual = D(0), debit = D(0), debitTax = D(0); const moves = [];
  for (const l of i.lines) {
    const x = have.get(l.grnLineId); if (!x) throw badRequest('A line does not belong to this receipt');
    const q = D(l.quantity), before = used.get(x.id) ?? D(0);
    if (before.plus(q).gt(x.returnable)) throw rule('QUANTITY_EXCEEDED', `Only ${Number(D(x.returnable).minus(before))} of ${x.title} can be returned`);
    const unbilledLeft = D(x.toInvoice).minus(before), unbilled = unbilledLeft.lte(0) ? D(0) : unbilledLeft.lt(q) ? unbilledLeft : q, billedQty = q.minus(unbilled);
    used.set(x.id, before.plus(q)); accrual = accrual.plus(round(unbilled.times(x.unitCost), 4));
    if (billedQty.gt(0)) { const b = (await repo.billed(db, x.id))!, t = round(D(b.tax).times(billedQty).div(b.q), dp); debit = debit.plus(round(D(b.sub).times(billedQty).div(b.q), dp)).plus(t); debitTax = debitTax.plus(t); }
    const avg = D(costs.get(x.variantId) ?? 0); goods = goods.plus(round(q.times(avg), 4));
    moves.push({ warehouseId: g.warehouseId, variantId: x.variantId, bucket: l.bucket, qty: q.neg(), unitCost: avg });
    await repo.bumpGrnLine(db, x.id, { returned: q, debited: billedQty });
    await db.insert('PurchaseReturnLines', { PurchaseReturnId: id, GrnLineId: x.id, VariantId: x.variantId, Quantity: q, Bucket: l.bucket, DebitedQty: billedQty });
  }
  await moveStock(db, { reason: 'PURCHASE_RETURN', type: 'PurchaseReturn', id, note: i.reason }, moves);
  const tax = pack.inputTaxRecoverable ? debitTax : D(0), note = debit.gt(0) ? (await nextTaxNumber(db, ctx, 'DEBIT_NOTE', `D${ctx.store.code}`, today)).number : null;
  await post(db, { entityId: g.legalEntityId, storeId: g.storeId, date: today, sourceType: 'PurchaseReturn', sourceId: id, memo: i.reason, lines: [{ account: 'GRNI', debit: accrual }, { account: 'AP', debit: debit, party: { type: 'SUPPLIER', id: g.supplierId } }, { account: 'INPUT_TAX', credit: tax }, { account: 'INVENTORY', credit: goods }, { account: 'PRICE_VARIANCE', debit: goods.plus(tax).minus(accrual).minus(debit) }] });
  await db.update('PurchaseReturns', id, { GoodsValue: goods, DebitTotal: debit, DebitTax: debitTax, DebitNoteNo: note });
  await db.audit('CREATE', 'PurchaseReturns', id, { after: { ...i, debit, debitNote: note }, storeId: g.storeId });
  return { id, number: (await db.get('PurchaseReturns', id)).number, debitNoteNo: note, debitTotal: debit.toFixed(4) };
}
export async function purchaseReturn(db: Uow, id: number) { const r = await db.get('PurchaseReturns', id, 'Purchase return'); requirePerm(db.ctx, 'purchases.read', r.storeId); return { ...r, supplierName: (await db.get('Suppliers', r.supplierId)).name, grnNumber: (await db.get('Grns', r.grnId)).number, lines: await repo.returnLines(db, id) }; }
export async function suggestions(db: Uow, warehouseId: number) { const w = await activeWarehouse(db, warehouseId); requirePerm(db.ctx, 'purchases.write', w.storeId); return repo.reorder(db, w.id, (await getSettings(db)).stock.lowStockDefault); }
