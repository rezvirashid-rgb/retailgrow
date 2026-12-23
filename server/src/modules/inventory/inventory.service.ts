import { D, businessDate, round, type Permission } from '@rf/shared';
import { can, requirePerm } from '../../shared/context';
import { badRequest, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { variantBySku } from '../catalog/catalog.repo';
import { post, type PostLine } from '../finance/posting.service';
import { getSettings } from '../settings/settings.service';
import * as repo from './inventory.repo';
import { otherApprovers } from './movements.repo';
import * as stock from './stock.repo';
import { activeWarehouse, averageCosts, moveStock, receiveCost, type Move } from './stock.service';

export type AdjustmentType = 'OPENING' | 'ADJUSTMENT' | 'DAMAGE' | 'SCRAP';
export interface AdjustLine { variantId: number; quantity: string; unitCost?: string | null }
export async function balances(db: Uow, q: any) {
  const s = await getSettings(db), r = await repo.balances(db, q, s.stock.lowStockDefault, db.inStores('w.StoreId', 'stock.read'));
  if (!can(db.ctx, 'pricing.cost')) r.rows.forEach((x) => { delete x.avgCost; delete x.value; });
  return r;
}
/** Records an adjustment. Small ones by an approver take effect at once; the rest wait for approval by someone else. */
export async function createAdjustment(db: Uow, i: { warehouseId: number; type: AdjustmentType; note?: string | null; lines: AdjustLine[] }) {
  const w = await activeWarehouse(db, i.warehouseId);
  requirePerm(db.ctx, 'stock.adjust', w.storeId);
  if (new Set(i.lines.map((l) => l.variantId)).size !== i.lines.length) throw badRequest('An item appears twice. Combine the quantities.');
  if (i.type !== 'ADJUSTMENT' && i.lines.some((l) => D(l.quantity).lte(0))) throw badRequest('Quantities must be above zero');
  if (i.type === 'OPENING' && i.lines.some((l) => l.unitCost == null)) throw badRequest('Opening stock needs a unit cost');
  const id = await db.insert('StockAdjustments', { Number: await db.nextNumber('ADJ'), WarehouseId: w.id, Type: i.type, Note: i.note, CreatedBy: db.ctx.userId });
  await db.insertMany('StockAdjustmentLines', i.lines.map((l) => ({ AdjustmentId: id, VariantId: l.variantId, Quantity: l.quantity, UnitCost: l.unitCost ?? null })));
  const costs = await averageCosts(db, w.legalEntityId, i.lines.map((l) => l.variantId));
  const value = i.lines.reduce((a, l) => a.plus(D(l.quantity).abs().times(l.unitCost ?? costs.get(l.variantId) ?? 0)), D(0));
  const limit = (await getSettings(db)).stock.adjustmentApprovalAbove;
  const auto = i.type === 'OPENING' ? can(db.ctx, 'stock.approve', w.storeId) : value.lte(limit);
  await db.audit('CREATE', 'StockAdjustments', id, { after: { ...i, value }, storeId: w.storeId });
  if (auto) await apply(db, id);
  return { id, status: auto ? 'COMPLETED' : 'PENDING' };
}
/** Two people must be involved, unless the business only has one person who could approve. */
export async function assertNotSelf(db: Uow, by: number | null, perm: Permission, storeId: number, message: string) {
  if (by !== null && by === db.ctx.userId && await otherApprovers(db, perm, storeId) > 0) throw rule('SELF_APPROVAL', message);
}
export async function decideAdjustment(db: Uow, id: number, approve: boolean, note?: string | null) {
  const a = await db.get('StockAdjustments', id, 'Adjustment'), w = await activeWarehouse(db, a.warehouseId);
  requirePerm(db.ctx, 'stock.approve', w.storeId);
  if (approve) await assertNotSelf(db, a.createdBy, 'stock.approve', w.storeId, 'Someone else must approve an adjustment you created');
  if (!approve) { await db.transition('StockAdjustments', id, ['PENDING'], 'REJECTED', { ApprovedBy: db.ctx.userId, ApprovedAt: new Date() }, note); await db.audit('REJECT', 'StockAdjustments', id); return; }
  await apply(db, id);
}
async function apply(db: Uow, id: number) {
  await db.transition('StockAdjustments', id, ['PENDING'], 'COMPLETED', { ApprovedBy: db.ctx.userId, ApprovedAt: new Date() });
  const a = await db.get('StockAdjustments', id), w = await activeWarehouse(db, a.warehouseId), lines = await repo.adjustmentLines(db, id), type = a.type as AdjustmentType;
  await adjust(db, w, { type: 'StockAdjustment', id, note: a.note, reason: type }, lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, unitCost: l.unitCost })), type);
  await db.audit('APPLY', 'StockAdjustments', id, { storeId: w.storeId });
}
/** Moves stock and posts its value. Shared by adjustments and stock counts. */
export async function adjust(db: Uow, w: Row, src: { type: string; id: number; note?: string | null; reason: string }, lines: AdjustLine[], type: AdjustmentType) {
  const costs = await averageCosts(db, w.legalEntityId, lines.map((l) => l.variantId)), moves: Move[] = [], gl: PostLine[] = [];
  const against = type === 'OPENING' ? 'OPENING' : 'STOCK_ADJUSTMENT';
  for (const l of [...lines].sort((x, y) => x.variantId - y.variantId)) {
    const q = D(l.quantity), avg = costs.get(l.variantId) ?? '0';
    if (type === 'DAMAGE') { moves.push({ warehouseId: w.id, variantId: l.variantId, bucket: 'ONHAND', qty: q.neg(), unitCost: avg }, { warehouseId: w.id, variantId: l.variantId, bucket: 'DAMAGED', qty: q, unitCost: avg }); continue; }
    if (type === 'SCRAP' || q.isNegative()) {
      moves.push({ warehouseId: w.id, variantId: l.variantId, bucket: type === 'SCRAP' ? 'DAMAGED' : 'ONHAND', qty: q.abs().neg(), unitCost: avg });
      const v = round(q.abs().times(avg), 4); gl.push({ account: 'STOCK_ADJUSTMENT', debit: v }, { account: 'INVENTORY', credit: v });
      continue;
    }
    const cost = l.unitCost ?? avg, r = await receiveCost(db, w.legalEntityId, l.variantId, q, cost);
    moves.push({ warehouseId: w.id, variantId: l.variantId, bucket: 'ONHAND', qty: q, unitCost: cost });
    gl.push({ account: 'INVENTORY', debit: r.value }, { account: against, credit: r.value }, ...varianceLines(r.variance));
  }
  await moveStock(db, { reason: src.reason, type: src.type, id: src.id, note: src.note }, moves);
  await post(db, { entityId: w.legalEntityId, storeId: w.storeId, date: businessDate(new Date(), w.timezone), sourceType: src.type, sourceId: src.id, memo: src.note ?? undefined, lines: gl, shiftIfClosed: true });
}
/** Keeps the inventory account equal to quantity × average cost. */
export const varianceLines = (v: ReturnType<typeof D>): PostLine[] => (v.isZero() ? [] : v.gt(0) ? [{ account: 'INVENTORY', debit: v }, { account: 'COGS', credit: v }] : [{ account: 'COGS', debit: v.neg() }, { account: 'INVENTORY', credit: v.neg() }]);

export async function setLevels(db: Uow, i: { warehouseId: number; variantId: number; reorderPoint?: string | null; bin?: string | null }) {
  const w = await activeWarehouse(db, i.warehouseId); requirePerm(db.ctx, 'stock.adjust', w.storeId);
  await stock.ensureBalance(db, w.id, i.variantId); await repo.setLevels(db, w.id, i.variantId, i);
}
/** CSV columns: sku, quantity, unitCost. */
export async function importOpening(db: Uow, warehouseId: number, rows: Record<string, string>[], dryRun: boolean) {
  requirePerm(db.ctx, 'stock.adjust', (await db.get('Warehouses', warehouseId, 'Warehouse')).storeId);
  const errors: { row: number; message: string }[] = [], lines: AdjustLine[] = [], seen = new Set<string>();
  for (const [n, r] of rows.entries()) {
    const bad = (message: string) => errors.push({ row: n + 2, message });
    if (!r.sku) { bad('SKU is missing'); continue; }
    if (seen.has(r.sku.toLowerCase())) { bad('SKU is repeated'); continue; } seen.add(r.sku.toLowerCase());
    if (!/^\d+(\.\d{1,3})?$/.test(r.quantity ?? '') || Number(r.quantity) <= 0) { bad('Quantity must be above zero'); continue; }
    if (!/^\d+(\.\d{1,4})?$/.test(r.unitCost ?? '')) { bad('Unit cost is not a number'); continue; }
    const v = await variantBySku(db, r.sku);
    if (!v) { bad(`SKU ${r.sku} does not exist`); continue; } if (!v.trackStock) { bad(`${r.sku} does not track stock`); continue; }
    lines.push({ variantId: v.id, quantity: r.quantity, unitCost: r.unitCost });
  }
  if (errors.length || dryRun) return { valid: !errors.length, errors: errors.slice(0, 200), lines: lines.length };
  return { valid: true, errors: [], lines: lines.length, ...(await createAdjustment(db, { warehouseId, type: 'OPENING', note: 'Opening stock import', lines })) };
}
/** Compares every balance with its ledger and the inventory account with stock value. Empty lists mean all is well. */
export async function reconcile(db: Uow) {
  const drift = await stock.drift(db), value = await stock.valuation(db), gl = new Map((await repo.ledgerInventory(db)).map((r) => [r.legalEntityId, r.value]));
  const books = value.map((v) => ({ legalEntityId: v.legalEntityId, stockValue: v.value ?? '0', ledgerValue: gl.get(v.legalEntityId) ?? '0', difference: D(v.value ?? 0).minus(gl.get(v.legalEntityId) ?? 0).toFixed(4) }));
  return { drift, books, ok: !drift.length && books.every((b) => D(b.difference).abs().lt('0.05')) };
}
