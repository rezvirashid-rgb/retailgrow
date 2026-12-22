import { D, round, type Decimal, type Num } from '@rf/shared';
import { notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import * as repo from './stock.repo';

export interface Move { warehouseId: number; variantId: number; bucket: repo.Bucket; qty: Num; unitCost?: Num; force?: boolean }
export interface MoveSource { reason: string; type: string; id: number; note?: string | null }
const ORDER = { RESERVED: 0, ONHAND: 1, DAMAGED: 2, INTRANSIT: 3 };

/**
 * The only way stock changes. Updates balances and appends to the ledger in the caller's transaction.
 * Rows are always locked in the same order, which keeps parallel checkouts from deadlocking.
 */
export async function moveStock(db: Uow, source: MoveSource, moves: Move[]): Promise<void> {
  const merged = new Map<string, Move & { qty: Decimal }>();
  for (const m of moves) {
    const k = `${m.warehouseId}|${m.variantId}|${m.bucket}|${D(m.qty).isNegative()}`, cur = merged.get(k);
    if (cur) cur.qty = cur.qty.plus(m.qty); else merged.set(k, { ...m, qty: D(m.qty) });
  }
  const list = [...merged.values()].filter((m) => !m.qty.isZero()).sort((a, b) => a.warehouseId - b.warehouseId || a.variantId - b.variantId || ORDER[a.bucket] - ORDER[b.bucket] || a.qty.comparedTo(b.qty));
  const rows = [];
  for (const m of list) {
    let r = await repo.applyBalance(db, m);
    if (!r) {
      await repo.ensureBalance(db, m.warehouseId, m.variantId);
      r = await repo.applyBalance(db, m);
    }
    if (!r) {
      const b = await repo.balance(db, m.warehouseId, m.variantId);
      if (!b) throw notFound('Product');
      const available = m.bucket === 'DAMAGED' ? b.damaged : m.bucket === 'INTRANSIT' ? b.inTransit : b.available ?? '0';
      throw rule('INSUFFICIENT_STOCK', `Not enough stock of ${b.title}${b.name ? ` ${b.name}` : ''} (${b.sku}). Available: ${Number(available ?? 0)}`, { variantId: m.variantId, sku: b.sku, available: String(Number(available ?? 0)), requested: m.qty.abs().toString() });
    }
    rows.push({ WarehouseId: m.warehouseId, VariantId: m.variantId, Bucket: m.bucket, Quantity: m.qty, BalanceAfter: D(r.after), UnitCost: D(m.unitCost ?? 0), Reason: source.reason, SourceType: source.type, SourceId: source.id, Note: source.note ?? null, ActorId: db.ctx.userId });
  }
  await db.insertMany('StockMovements', rows);
}

/**
 * Blends a receipt into the moving-average cost. Call BEFORE moving the stock in.
 * `variance` is the part of the receipt value the average cannot absorb (rounding, or stock that had gone
 * negative). Posting it to cost of sales keeps the inventory account equal to quantity × average cost.
 */
export async function receiveCost(db: Uow, entityId: number, variantId: number, qty: Num, unitCost: Num): Promise<{ avg: Decimal; value: Decimal; variance: Decimal }> {
  const old = await repo.lockCost(db, entityId, variantId);
  const have = D(await repo.ownedQty(db, entityId, variantId)), q = D(qty), cost = round(unitCost, 4);
  const avg = have.gt(0) ? round(have.times(old.avgCost).plus(q.times(cost)).div(have.plus(q)), 4) : cost;
  await repo.saveCost(db, entityId, variantId, avg, cost);
  const value = round(q.times(cost), 4);
  return { avg, value, variance: round(have.plus(q).times(avg).minus(have.times(old.avgCost)).minus(value), 4) };
}
export const averageCosts = repo.costs;
export async function activeWarehouse(db: Uow, id: number): Promise<Row> {
  const w = await repo.warehouse(db, id);
  if (!w) throw notFound('Warehouse');
  if (w.status !== 'ACTIVE') throw rule('WAREHOUSE_INACTIVE', `${w.name} is not active`);
  return w;
}
