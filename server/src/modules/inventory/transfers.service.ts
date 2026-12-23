import { D, businessDate, round, sum } from '@rf/shared';
import { can, requirePerm } from '../../shared/context';
import { badRequest, forbidden, notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { variantBySku } from '../catalog/catalog.repo';
import { post } from '../finance/posting.service';
import * as sales from '../sales/sales.repo';
import { adjust, assertNotSelf } from './inventory.service';
import * as repo from './movements.repo';
import { activeWarehouse, averageCosts, moveStock } from './stock.service';

// Transfers -----------------------------------------------------------------------------------------------------------
export async function requestTransfer(db: Uow, i: { fromWarehouseId: number; toWarehouseId: number; note?: string | null; lines: { variantId: number; quantity: string }[] }) {
  const f = await activeWarehouse(db, i.fromWarehouseId), t = await activeWarehouse(db, i.toWarehouseId);
  if (!can(db.ctx, 'stock.transfer', f.storeId) && !can(db.ctx, 'stock.transfer', t.storeId)) throw forbidden('You do not have access to these stores');
  if (f.id === t.id) throw badRequest('Choose two different warehouses');
  if (f.legalEntityId !== t.legalEntityId) throw rule('DIFFERENT_ENTITY', 'These warehouses belong to different legal entities. Moving goods between them is a sale, not a transfer.');
  if (!f.transferEligible || !t.transferEligible) throw rule('NOT_ELIGIBLE', `${f.transferEligible ? t.name : f.name} does not take part in transfers`);
  if (new Set(i.lines.map((l) => l.variantId)).size !== i.lines.length) throw badRequest('An item appears twice. Combine the quantities.');
  const id = await db.insert('StockTransfers', { Number: await db.nextNumber('TRF'), FromWarehouseId: f.id, ToWarehouseId: t.id, Note: i.note, CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName });
  await db.insertMany('StockTransferLines', i.lines.map((l) => ({ TransferId: id, VariantId: l.variantId, RequestedQty: l.quantity })));
  await db.history('StockTransfers', id, null, 'REQUESTED'); await db.audit('CREATE', 'StockTransfers', id, { after: i, storeId: f.storeId });
  await db.emit('transfer.requested', { transferId: id, storeId: f.storeId });
  return { id };
}
export async function actTransfer(db: Uow, id: number, i: { action: 'approve' | 'reject' | 'dispatch' | 'receive' | 'cancel'; note?: string | null; lines?: { lineId: number; quantity: string; damaged?: string; note?: string | null }[] }) {
  const t = await repo.lockTransfer(db, id); if (!t) throw notFound('Transfer');
  const f = await activeWarehouse(db, t.fromWarehouseId), to = await activeWarehouse(db, t.toWarehouseId), lines = await repo.transferLines(db, id);
  const go = async (from: string[], status: string, extra = {}) => { await db.transition('StockTransfers', id, from, status, extra, i.note); await db.audit(i.action.toUpperCase(), 'StockTransfers', id, { after: { lines: i.lines, note: i.note }, storeId: i.action === 'receive' ? to.storeId : f.storeId }); };
  const given = (l: Row) => i.lines?.find((x) => x.lineId === l.id);
  if (!can(db.ctx, 'stock.transfer', f.storeId) && !can(db.ctx, 'stock.transfer', to.storeId)) throw notFound('Transfer');
  if (i.lines?.some((x) => !lines.some((l) => l.id === x.lineId))) throw badRequest('A line does not belong to this transfer');
  if (i.action === 'approve' || i.action === 'reject') { requirePerm(db.ctx, 'stock.transfer_approve', f.storeId); await go(['REQUESTED'], i.action === 'approve' ? 'APPROVED' : 'REJECTED'); }
  else if (i.action === 'cancel') { requirePerm(db.ctx, 'stock.transfer', f.storeId); await go(['REQUESTED', 'APPROVED'], 'CANCELLED'); }
  else if (i.action === 'dispatch') {
    requirePerm(db.ctx, 'stock.transfer', f.storeId); await go(['APPROVED'], 'DISPATCHED', { DispatchedAt: new Date() });
    const costs = await averageCosts(db, f.legalEntityId, lines.map((l) => l.variantId)), out = lines.map((l) => ({ l, q: D(given(l)?.quantity ?? l.requestedQty) }));
    if (out.some((x) => x.q.gt(x.l.requestedQty))) throw badRequest('You cannot send more than was requested');
    if (sum(out.map((x) => x.q)).isZero()) throw badRequest('Enter what is being sent');
    // The goods leave the shelf but are not available at the other end until someone there receives them.
    await moveStock(db, { reason: 'TRANSFER_OUT', type: 'StockTransfer', id }, out.flatMap(({ l, q }) => { const c = costs.get(l.variantId) ?? 0; return [{ warehouseId: f.id, variantId: l.variantId, bucket: 'ONHAND' as const, qty: q.neg(), unitCost: c }, { warehouseId: to.id, variantId: l.variantId, bucket: 'INTRANSIT' as const, qty: q, unitCost: c }]; }));
    for (const { l, q } of out) await db.update('StockTransferLines', l.id, { DispatchedQty: q, UnitCost: costs.get(l.variantId) ?? 0 });
    await db.emit('transfer.dispatched', { transferId: id, storeId: to.storeId });
  } else {
    requirePerm(db.ctx, 'stock.transfer', to.storeId);
    const got = lines.map((l) => { const g = given(l), q = D(g ? g.quantity : l.dispatchedQty), damaged = D(g?.damaged ?? 0); if (q.plus(damaged).gt(l.dispatchedQty)) throw badRequest(`${l.title}: more received than was sent`); return { l, q, damaged, missing: D(l.dispatchedQty).minus(q).minus(damaged), note: g?.note }; });
    const off = got.some((g) => !g.missing.isZero() || !g.damaged.isZero());
    if (off && !i.note && !got.some((g) => g.note)) throw rule('NOTE_REQUIRED', 'Explain what is missing or damaged');
    await go(['DISPATCHED'], 'RECEIVED', { ReceivedAt: new Date(), HasDiscrepancy: off });
    const costs = await averageCosts(db, to.legalEntityId, lines.map((l) => l.variantId));
    await moveStock(db, { reason: 'TRANSFER_IN', type: 'StockTransfer', id, note: i.note }, got.flatMap(({ l, q, damaged }) => { const m = { warehouseId: to.id, variantId: l.variantId, unitCost: costs.get(l.variantId) ?? 0 }; return [{ ...m, bucket: 'INTRANSIT' as const, qty: D(l.dispatchedQty).neg() }, { ...m, bucket: 'ONHAND' as const, qty: q }, { ...m, bucket: 'DAMAGED' as const, qty: damaged }]; }));
    for (const g of got) await db.update('StockTransferLines', g.l.id, { ReceivedQty: g.q, DamagedQty: g.damaged, Note: g.note });
    const lost = sum(got.map((g) => round(g.missing.times(costs.get(g.l.variantId) ?? 0), 4)));
    await post(db, { entityId: to.legalEntityId, storeId: to.storeId, date: businessDate(new Date(), to.timezone), sourceType: 'StockTransfer', sourceId: id, memo: `${t.number}: lost in transit`, lines: [{ account: 'STOCK_ADJUSTMENT', debit: lost }, { account: 'INVENTORY', credit: lost }] });
    if (off) await db.emit('transfer.discrepancy', { transferId: id, storeId: to.storeId });
  }
  return { status: (await db.get('StockTransfers', id)).status };
}
export async function transfer(db: Uow, id: number) {
  const t = await db.get('StockTransfers', id, 'Transfer'), f = await db.get('Warehouses', t.fromWarehouseId), to = await db.get('Warehouses', t.toWarehouseId);
  if (!can(db.ctx, 'stock.read', f.storeId) && !can(db.ctx, 'stock.read', to.storeId)) throw forbidden('You do not have access to these stores');
  const lines = await repo.transferLines(db, id); if (!can(db.ctx, 'pricing.cost')) lines.forEach((l) => delete l.unitCost);
  return { ...t, fromName: f.name, toName: to.name, fromStoreId: f.storeId, toStoreId: to.storeId, lines, history: await sales.history(db, 'StockTransfers', id) };
}

// Counts --------------------------------------------------------------------------------------------------------------
export async function startCount(db: Uow, i: { warehouseId: number; categoryId?: number | null; blind: boolean; note?: string | null }) {
  const w = await activeWarehouse(db, i.warehouseId); requirePerm(db.ctx, 'stock.count', w.storeId);
  const id = await db.insert('StockCounts', { Number: await db.nextNumber('CNT'), WarehouseId: w.id, CategoryId: i.categoryId, Blind: i.blind, Note: i.note, CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName });
  if (!await repo.seedCount(db, id, w.id, i.categoryId ?? null)) throw rule('NOTHING_TO_COUNT', 'There is nothing stocked here to count');
  await db.audit('CREATE', 'StockCounts', id, { after: i, storeId: w.storeId });
  return { id };
}
async function open(db: Uow, id: number, perm: 'stock.count' | 'stock.approve') { const c = await db.get('StockCounts', id, 'Stock count'), w = await activeWarehouse(db, c.warehouseId); requirePerm(db.ctx, perm, w.storeId); return { c, w }; }
/** `add` lets several people, or repeated scans, build up one number. */
export async function enterCounts(db: Uow, id: number, i: { lines: { variantId?: number; code?: string; quantity: string }[]; add: boolean }) {
  const { c, w } = await open(db, id, 'stock.count');
  if (c.status !== 'COUNTING') throw rule('COUNT_CLOSED', 'This count is no longer open');
  for (const l of i.lines) {
    const variantId = l.variantId ?? (l.code ? (await variantBySku(db, l.code))?.id : undefined);
    if (!variantId || !await repo.saveCount(db, id, w.id, variantId, l.quantity, i.add)) throw rule('NOT_IN_COUNT', `${l.code ?? 'This item'} is not part of this count`);
  }
}
export async function actCount(db: Uow, id: number, i: { action: 'submit' | 'reopen' | 'approve' | 'cancel'; uncounted?: 'IGNORE' | 'ZERO'; note?: string | null }) {
  const { c, w } = await open(db, id, i.action === 'approve' || i.action === 'reopen' ? 'stock.approve' : 'stock.count');
  const go = async (from: string[], to: string, extra = {}) => { await db.transition('StockCounts', id, from, to, extra, i.note); await db.audit(i.action.toUpperCase(), 'StockCounts', id, { storeId: w.storeId, after: { note: i.note } }); };
  if (i.action === 'submit') {
    if (i.uncounted === 'ZERO') await repo.zeroUncounted(db, id, w.id);
    if (!(await repo.countLines(db, id)).some((l) => l.countedQty !== null)) throw rule('NOTHING_COUNTED', 'Nothing has been counted yet');
    await go(['COUNTING'], 'REVIEW', { SubmittedBy: db.ctx.userId }); await db.emit('count.review', { countId: id, storeId: w.storeId });
  } else if (i.action === 'reopen') await go(['REVIEW'], 'COUNTING');
  else if (i.action === 'cancel') await go(['COUNTING', 'REVIEW'], 'CANCELLED');
  else {
    await assertNotSelf(db, c.submittedBy, 'stock.approve', w.storeId, 'Someone else must approve a count you submitted');
    const off = (await repo.countLines(db, id)).filter((l) => l.countedQty !== null && !D(l.variance).isZero()), costs = await averageCosts(db, w.legalEntityId, off.map((l) => l.variantId));
    await go(['REVIEW'], 'COMPLETED', { ApprovedBy: db.ctx.userId, CompletedAt: new Date(), VarianceValue: sum(off.map((l) => round(D(l.variance).times(costs.get(l.variantId) ?? 0), 4))) });
    await adjust(db, w, { type: 'StockCount', id, reason: 'COUNT', note: c.number }, off.map((l) => ({ variantId: l.variantId, quantity: l.variance })), 'ADJUSTMENT');
  }
  return { status: (await db.get('StockCounts', id)).status };
}
/** In a blind count the expected numbers stay hidden from everyone while counting, so nobody copies them. */
export async function count(db: Uow, id: number) {
  const c = await db.get('StockCounts', id, 'Stock count'), w = await db.get('Warehouses', c.warehouseId); requirePerm(db.ctx, 'stock.read', w.storeId);
  const lines = await repo.countLines(db, id), hide = c.blind && (c.status === 'COUNTING' || !can(db.ctx, 'stock.approve', w.storeId));
  if (hide) lines.forEach((l) => { delete l.expectedQty; delete l.variance; });
  return { ...c, varianceValue: can(db.ctx, 'pricing.cost') ? c.varianceValue : undefined, warehouseName: w.name, categoryName: c.categoryId ? (await db.get('Categories', c.categoryId)).name : null, storeId: w.storeId, expectedHidden: hide, lines, history: await sales.history(db, 'StockCounts', id) };
}
