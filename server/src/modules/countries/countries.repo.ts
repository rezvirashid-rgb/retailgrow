import type { CountryPack, TaxRule } from '@rf/shared';
import type { Uow } from '../../shared/uow';

export const list = (db: Uow) => db.q(`SELECT c.Code, c.Name, c.Status, c.CurrentVersion, c.UpdatedAt, p.PackJson FROM dbo.Countries c JOIN dbo.CountryPacks p ON p.CountryCode = c.Code AND p.Version = c.CurrentVersion ORDER BY c.Name`);
export const current = (db: Uow, code: string) => db.one(`SELECT c.Status, p.Version, p.PackJson FROM dbo.Countries c JOIN dbo.CountryPacks p ON p.CountryCode = c.Code AND p.Version = c.CurrentVersion WHERE c.Code = @code`, { code });
export const versions = (db: Uow, code: string) => db.q(`SELECT Version, CreatedAt, CreatedBy, PackJson FROM dbo.CountryPacks WHERE CountryCode = @code ORDER BY Version DESC`, { code });
export async function save(db: Uow, pack: CountryPack, status: string, by: string): Promise<number> {
  const c = await db.one(`SELECT CurrentVersion FROM dbo.Countries WITH (UPDLOCK, HOLDLOCK) WHERE Code = @code`, { code: pack.code });
  const version = (c?.currentVersion ?? 0) + 1;
  if (c) await db.exec(`UPDATE dbo.Countries SET Name = @name, Status = @status, CurrentVersion = @version, UpdatedAt = SYSUTCDATETIME() WHERE Code = @code`, { code: pack.code, name: pack.name, status, version });
  else await db.exec(`INSERT dbo.Countries (Code, Name, Status, CurrentVersion) VALUES (@code, @name, @status, @version)`, { code: pack.code, name: pack.name, status, version });
  await db.exec(`INSERT dbo.CountryPacks (CountryCode, Version, PackJson, CreatedBy) VALUES (@code, @version, @pack, @by)`, { code: pack.code, version, pack: JSON.stringify(pack), by });
  return version;
}
export const setStatus = (db: Uow, code: string, status: string) => db.exec(`UPDATE dbo.Countries SET Status = @status, UpdatedAt = SYSUTCDATETIME() WHERE Code = @code`, { code, status });

export const entity = (db: Uow, id: number) => db.one(`SELECT e.*, p.PackJson FROM dbo.LegalEntities e JOIN dbo.CountryPacks p ON p.CountryCode = e.CountryCode AND p.Version = e.PackVersion WHERE e.TenantId = @tid AND e.Id = @id`, { id });
export const store = (db: Uow, id: number) => db.one(`SELECT * FROM dbo.Stores WHERE TenantId = @tid AND Id = @id`, { id });

export const taxCodes = (db: Uow, country?: string | null) => db.q(`SELECT * FROM dbo.TaxCodes WHERE TenantId = @tid AND (@country IS NULL OR CountryCode = @country) ORDER BY CountryCode, IsDefault DESC, Name`, { country });
export const taxRates = (db: Uow, country?: string | null) => db.q(`SELECT * FROM dbo.TaxRates WHERE TenantId = @tid AND (@country IS NULL OR CountryCode = @country) ORDER BY CountryCode, TaxCode, Jurisdiction, Sequence, EffectiveFrom`, { country });
export const taxRulesOn = async (db: Uow, country: string, date: string, /** Also rules that start up to this day. */ until = date): Promise<TaxRule[]> => (await db.q(`SELECT * FROM dbo.TaxRates WHERE TenantId = @tid AND CountryCode = @country AND EffectiveFrom <= @until AND (EffectiveTo IS NULL OR EffectiveTo >= @date)`, { country, date, until }))
  .map((r) => ({ taxCode: r.taxCode, component: r.component, label: r.label, rate: String(Number(r.rate)), scope: r.scope, jurisdiction: r.jurisdiction, sequence: r.sequence, compound: r.compound, priceAbove: r.priceAbove, priceUpTo: r.priceUpTo, effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo }));
/** Ends rules that a new rate replaces, so that no two versions apply on the same day. */
export const closeRates = (db: Uow, r: { country: string; taxCode: string; component: string; jurisdiction: string | null; scope: string; priceAbove: unknown; priceUpTo: unknown; from: string }) =>
  db.exec(`UPDATE dbo.TaxRates SET EffectiveTo = DATEADD(DAY, -1, CAST(@from AS DATE)) WHERE TenantId = @tid AND CountryCode = @country AND TaxCode = @taxCode AND Component = @component AND ISNULL(Jurisdiction, '') = ISNULL(@jurisdiction, '') AND Scope = @scope
    AND ISNULL(PriceAbove, -1) = ISNULL(CAST(@priceAbove AS DECIMAL(19,4)), -1) AND ISNULL(PriceUpTo, -1) = ISNULL(CAST(@priceUpTo AS DECIMAL(19,4)), -1) AND EffectiveFrom < @from AND (EffectiveTo IS NULL OR EffectiveTo >= @from)`, r);
/** Calling codes of every country the business has a company in, longest first. */
export const phonePrefixes = async (db: Uow) => [...new Set((await db.q<{ pack: { phonePrefix: string } }>(`SELECT p.PackJson FROM dbo.LegalEntities e JOIN dbo.CountryPacks p ON p.CountryCode = e.CountryCode AND p.Version = e.PackVersion WHERE e.TenantId = @tid`)).map((x) => x.pack.phonePrefix))].sort((a, b) => b.length - a.length);
