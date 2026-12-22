import type { Decimal } from '@rf/shared';
import type { Uow } from '../../shared/uow';

export type Bucket = 'ONHAND' | 'RESERVED' | 'DAMAGED' | 'INTRANSIT';
const COLUMN: Record<Bucket, string> = { ONHAND: 'OnHand', RESERVED: 'Reserved', DAMAGED: 'Damaged', INTRANSIT: 'InTransit' };

export const ensureBalance = (db: Uow, warehouseId: number, variantId: number) => db.exec(`INSERT dbo.StockBalances (TenantId, WarehouseId, VariantId) SELECT @tid, @warehouseId, @variantId
  WHERE NOT EXISTS (SELECT 1 FROM dbo.StockBalances WITH (UPDLOCK, HOLDLOCK) WHERE TenantId = @tid AND WarehouseId = @warehouseId AND VariantId = @variantId)`, { warehouseId, variantId });
/** Changes one bucket only if the rule for that bucket still holds. Check and change are one statement, so two tills cannot both take the last unit. */
export async function applyBalance(db: Uow, m: { warehouseId: number; variantId: number; bucket: Bucket; qty: Decimal; force?: boolean }): Promise<{ after: string } | undefined> {
  const col = COLUMN[m.bucket];
  const guard = m.force || m.qty.gt(0) && m.bucket !== 'RESERVED' ? '' : m.bucket === 'ONHAND' ? 'AND OnHand + @qty >= Reserved' : m.bucket === 'RESERVED' ? 'AND Reserved + @qty >= 0 AND (@qty < 0 OR OnHand - Reserved >= @qty)' : `AND ${col} + @qty >= 0`;
  return db.one(`UPDATE dbo.StockBalances SET ${col} += @qty, UpdatedAt = SYSUTCDATETIME() OUTPUT inserted.${col} After WHERE TenantId = @tid AND WarehouseId = @warehouseId AND VariantId = @variantId ${guard}`, { warehouseId: m.warehouseId, variantId: m.variantId, qty: m.qty });
}
export const balance = (db: Uow, warehouseId: number, variantId: number) => db.one(`SELECT b.*, b.OnHand - b.Reserved Available, v.SKU, p.Title, v.Name FROM dbo.ProductVariants v JOIN dbo.Products p ON p.TenantId = v.TenantId AND p.Id = v.ProductId
  LEFT JOIN dbo.StockBalances b ON b.TenantId = v.TenantId AND b.VariantId = v.Id AND b.WarehouseId = @warehouseId WHERE v.TenantId = @tid AND v.Id = @variantId`, { warehouseId, variantId });
export const warehouse = (db: Uow, id: number) => db.one(`SELECT w.*, s.LegalEntityId, s.Name StoreName, s.Timezone FROM dbo.Warehouses w JOIN dbo.Stores s ON s.TenantId = w.TenantId AND s.Id = w.StoreId WHERE w.TenantId = @tid AND w.Id = @id`, { id });
export const lockCost = async (db: Uow, entityId: number, variantId: number) => {
  await db.exec(`INSERT dbo.VariantCosts (TenantId, LegalEntityId, VariantId) SELECT @tid, @entityId, @variantId WHERE NOT EXISTS (SELECT 1 FROM dbo.VariantCosts WITH (UPDLOCK, HOLDLOCK) WHERE TenantId = @tid AND LegalEntityId = @entityId AND VariantId = @variantId)`, { entityId, variantId });
  return (await db.one<{ avgCost: string; lastCost: string }>(`SELECT AvgCost, LastCost FROM dbo.VariantCosts WITH (XLOCK, ROWLOCK) WHERE TenantId = @tid AND LegalEntityId = @entityId AND VariantId = @variantId`, { entityId, variantId }))!;
};
export const ownedQty = async (db: Uow, entityId: number, variantId: number) => (await db.one<{ q: string | null }>(`SELECT SUM(b.OnHand + b.Damaged + b.InTransit) q FROM dbo.StockBalances b JOIN dbo.Warehouses w ON w.TenantId = b.TenantId AND w.Id = b.WarehouseId JOIN dbo.Stores s ON s.TenantId = w.TenantId AND s.Id = w.StoreId
  WHERE b.TenantId = @tid AND s.LegalEntityId = @entityId AND b.VariantId = @variantId`, { entityId, variantId }))?.q ?? '0';
export const saveCost = (db: Uow, entityId: number, variantId: number, avg: Decimal, last: Decimal) => db.exec(`UPDATE dbo.VariantCosts SET AvgCost = @avg, LastCost = @last WHERE TenantId = @tid AND LegalEntityId = @entityId AND VariantId = @variantId`, { entityId, variantId, avg, last });
/** Holds shared locks until commit, so a receipt cannot change the average between reading it here and moving the stock. */
export const costs = async (db: Uow, entityId: number, variantIds: number[]) => new Map((await db.q<{ variantId: number; avgCost: string }>(`SELECT VariantId, AvgCost FROM dbo.VariantCosts WITH (REPEATABLEREAD, ROWLOCK) WHERE TenantId = @tid AND LegalEntityId = @entityId AND VariantId IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`, { entityId, ids: JSON.stringify(variantIds) })).map((r) => [r.variantId, r.avgCost]));
/** Any row returned here means a balance has drifted from its ledger. */
export const drift = (db: Uow) => db.q(`WITH led AS (SELECT WarehouseId, VariantId, Bucket, SUM(Quantity) q FROM dbo.StockMovements WHERE TenantId = @tid GROUP BY WarehouseId, VariantId, Bucket),
  bal AS (SELECT WarehouseId, VariantId, x.Bucket, x.q FROM dbo.StockBalances CROSS APPLY (VALUES ('ONHAND', OnHand), ('RESERVED', Reserved), ('DAMAGED', Damaged), ('INTRANSIT', InTransit)) x(Bucket, q) WHERE TenantId = @tid)
  SELECT COALESCE(bal.WarehouseId, led.WarehouseId) WarehouseId, COALESCE(bal.VariantId, led.VariantId) VariantId, COALESCE(bal.Bucket, led.Bucket) Bucket, ISNULL(bal.q, 0) Balance, ISNULL(led.q, 0) Ledger
  FROM bal FULL JOIN led ON led.WarehouseId = bal.WarehouseId AND led.VariantId = bal.VariantId AND led.Bucket = bal.Bucket WHERE ISNULL(bal.q, 0) <> ISNULL(led.q, 0)`);
export const valuation = (db: Uow) => db.q(`SELECT s.LegalEntityId, SUM((b.OnHand + b.Damaged + b.InTransit) * ISNULL(c.AvgCost, 0)) Value FROM dbo.StockBalances b JOIN dbo.Warehouses w ON w.TenantId = b.TenantId AND w.Id = b.WarehouseId JOIN dbo.Stores s ON s.TenantId = w.TenantId AND s.Id = w.StoreId
  LEFT JOIN dbo.VariantCosts c ON c.TenantId = b.TenantId AND c.LegalEntityId = s.LegalEntityId AND c.VariantId = b.VariantId WHERE b.TenantId = @tid GROUP BY s.LegalEntityId`);
