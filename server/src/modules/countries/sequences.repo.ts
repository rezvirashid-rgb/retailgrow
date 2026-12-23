import type { Uow } from '../../shared/uow';
export async function takeSequence(db: Uow, entityId: number, docType: string, series: string, fy: string): Promise<number> {
  const p = { entityId, docType, series, fy };
  const take = () => db.one<{ n: number }>(`UPDATE dbo.InvoiceSequences SET NextNo += 1 OUTPUT deleted.NextNo n WHERE TenantId = @tid AND LegalEntityId = @entityId AND DocType = @docType AND Series = @series AND FiscalYear = @fy`, p);
  const hit = await take();
  if (hit) return hit.n;
  await db.exec(`INSERT dbo.InvoiceSequences (TenantId, LegalEntityId, DocType, Series, FiscalYear) SELECT @tid, @entityId, @docType, @series, @fy
    WHERE NOT EXISTS (SELECT 1 FROM dbo.InvoiceSequences WITH (UPDLOCK, HOLDLOCK) WHERE TenantId = @tid AND LegalEntityId = @entityId AND DocType = @docType AND Series = @series AND FiscalYear = @fy)`, p);
  return (await take())!.n;
}
export const sequences = (db: Uow) => db.q(`SELECT s.*, e.Name EntityName FROM dbo.InvoiceSequences s JOIN dbo.LegalEntities e ON e.TenantId = s.TenantId AND e.Id = s.LegalEntityId WHERE s.TenantId = @tid ORDER BY e.Name, s.DocType, s.FiscalYear DESC, s.Series`);
/** Moves a device's offline series forward. Offline numbers are chosen by the device, so gaps are reported, not hidden. */
export async function claimOffline(db: Uow, entityId: number, series: string, fy: string, seq: number): Promise<number> {
  const p = { entityId, docType: 'INVOICE', series, fy, seq };
  await db.exec(`INSERT dbo.InvoiceSequences (TenantId, LegalEntityId, DocType, Series, FiscalYear) SELECT @tid, @entityId, @docType, @series, @fy
    WHERE NOT EXISTS (SELECT 1 FROM dbo.InvoiceSequences WITH (UPDLOCK, HOLDLOCK) WHERE TenantId = @tid AND LegalEntityId = @entityId AND DocType = @docType AND Series = @series AND FiscalYear = @fy)`, p);
  return (await db.one<{ n: number }>(`UPDATE dbo.InvoiceSequences SET NextNo = CASE WHEN NextNo <= @seq THEN @seq + 1 ELSE NextNo END OUTPUT deleted.NextNo n WHERE TenantId = @tid AND LegalEntityId = @entityId AND DocType = @docType AND Series = @series AND FiscalYear = @fy`, p))!.n;
}
export const nextOf = async (db: Uow, entityId: number, docType: string, series: string, fy: string) => (await db.one<{ n: number }>(`SELECT NextNo n FROM dbo.InvoiceSequences WHERE TenantId = @tid AND LegalEntityId = @entityId AND DocType = @docType AND Series = @series AND FiscalYear = @fy`, { entityId, docType, series, fy }))?.n ?? 1;
