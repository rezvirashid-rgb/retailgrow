import type { PageQuery, Uow } from '../../shared/uow';

export const categories = (db: Uow) => db.q(`SELECT c.*, (SELECT COUNT(*) FROM dbo.Products p WHERE p.TenantId = c.TenantId AND p.CategoryId = c.Id AND p.Status <> 'ARCHIVED') ProductCount FROM dbo.Categories c WHERE c.TenantId = @tid ORDER BY c.Name`);
/** Moves a whole branch when its parent changes. */
export const repath = (db: Uow, from: string, to: string) => db.exec(`UPDATE dbo.Categories SET Path = @to + SUBSTRING(Path, LEN(@from) + 1, 400) WHERE TenantId = @tid AND Path LIKE @from + '%'`, { from, to });
export const brands = (db: Uow) => db.q(`SELECT b.*, (SELECT COUNT(*) FROM dbo.Products p WHERE p.TenantId = b.TenantId AND p.BrandId = b.Id AND p.Status <> 'ARCHIVED') ProductCount FROM dbo.Brands b WHERE b.TenantId = @tid ORDER BY b.Name`);
export const byName = (db: Uow, table: 'Categories' | 'Brands', name: string) => db.one<{ id: number }>(`SELECT TOP 1 Id FROM dbo.${table} WHERE TenantId = @tid AND Name = @name ORDER BY Id`, { name });

/** Price list used by a store: its own list first, then its legal entity's default. */
const LIST_FOR_STORE = `SELECT TOP 2 l.Id, l.StoreId FROM dbo.PriceLists l JOIN dbo.Stores s ON s.TenantId = l.TenantId AND s.Id = @storeId WHERE l.TenantId = @tid AND l.Status = 'ACTIVE' AND (l.StoreId = s.Id OR (l.LegalEntityId = s.LegalEntityId AND l.IsDefault = 1))`;
const PRICE = `OUTER APPLY (SELECT TOP 1 pp.Price, pp.EffectiveTo FROM dbo.ProductPrices pp JOIN (${LIST_FOR_STORE}) l ON l.Id = pp.PriceListId WHERE pp.TenantId = v.TenantId AND pp.VariantId = v.Id AND pp.EffectiveFrom <= SYSUTCDATETIME() AND (pp.EffectiveTo IS NULL OR pp.EffectiveTo > SYSUTCDATETIME())
  ORDER BY CASE WHEN l.StoreId IS NULL THEN 1 ELSE 0 END, pp.EffectiveFrom DESC, pp.Id DESC) pr`;

export const products = (db: Uow, q: PageQuery & { categoryId?: number; brandId?: number; status?: string; storeId?: number | null }) => db.page({
  select: `p.Id, p.Title, p.Status, p.Unit, p.ImageFileId, p.TrackStock, p.CreatedAt, p.RowVer, c.Name CategoryName, b.Name BrandName, x.VariantCount, x.FirstSku, st.OnHand, st.Available, pr.MinPrice, pr.MaxPrice`,
  from: `dbo.Products p JOIN dbo.Categories c ON c.TenantId = p.TenantId AND c.Id = p.CategoryId LEFT JOIN dbo.Brands b ON b.TenantId = p.TenantId AND b.Id = p.BrandId
    OUTER APPLY (SELECT COUNT(*) VariantCount, MIN(SKU) FirstSku FROM dbo.ProductVariants v WHERE v.TenantId = p.TenantId AND v.ProductId = p.Id AND v.Status <> 'ARCHIVED') x
    OUTER APPLY (SELECT SUM(s.OnHand) OnHand, SUM(s.OnHand - s.Reserved) Available FROM dbo.StockBalances s JOIN dbo.ProductVariants v ON v.TenantId = s.TenantId AND v.Id = s.VariantId JOIN dbo.Warehouses w ON w.TenantId = s.TenantId AND w.Id = s.WarehouseId WHERE s.TenantId = p.TenantId AND v.ProductId = p.Id AND (@storeId IS NULL OR w.StoreId = @storeId)) st
    OUTER APPLY (SELECT MIN(pr.Price) MinPrice, MAX(pr.Price) MaxPrice FROM dbo.ProductVariants v ${PRICE} WHERE v.TenantId = p.TenantId AND v.ProductId = p.Id AND v.Status = 'ACTIVE') pr`,
  query: q, sort: { title: 'p.Title', status: 'p.Status', categoryName: 'c.Name', brandName: 'b.Name', onHand: 'st.OnHand', createdAt: 'p.CreatedAt', minPrice: 'pr.MinPrice' }, defaultSort: 'p.Title', tie: 'p.Id',
  params: { s: q.search ? `%${q.search}%` : null, exact: q.search, categoryPath: q.categoryId ? `%/${q.categoryId}/%` : null, brandId: q.brandId, status: q.status, storeId: q.storeId },
  where: ['p.TenantId = @tid', q.status ? 'p.Status = @status' : `p.Status <> 'ARCHIVED'`, q.categoryId && 'c.Path LIKE @categoryPath', q.brandId && 'p.BrandId = @brandId',
    q.search && `(p.Title LIKE @s OR EXISTS (SELECT 1 FROM dbo.ProductVariants v WHERE v.TenantId = p.TenantId AND v.ProductId = p.Id AND (v.SKU LIKE @s OR v.Barcode = @exact)))`] });
export const variants = (db: Uow, productId: number, storeId: number | null) => db.q(`SELECT v.*, pr.Price, (SELECT SUM(OnHand) FROM dbo.StockBalances s WHERE s.TenantId = v.TenantId AND s.VariantId = v.Id) OnHand, (SELECT SUM(OnHand - Reserved) FROM dbo.StockBalances s WHERE s.TenantId = v.TenantId AND s.VariantId = v.Id) Available,
  (SELECT TOP 1 AvgCost FROM dbo.VariantCosts c JOIN dbo.Stores st ON st.TenantId = c.TenantId AND st.LegalEntityId = c.LegalEntityId AND st.Id = @storeId WHERE c.TenantId = v.TenantId AND c.VariantId = v.Id) AvgCost FROM dbo.ProductVariants v ${PRICE} WHERE v.TenantId = @tid AND v.ProductId = @productId ORDER BY v.Id`, { productId, storeId });
export const productTaxCodes = (db: Uow, productId: number) => db.q(`SELECT CountryCode, TaxCode FROM dbo.ProductTaxCodes WHERE TenantId = @tid AND ProductId = @productId`, { productId });
export async function setTaxCodes(db: Uow, productId: number, codes: { countryCode: string; taxCode: string }[]) {
  await db.exec(`DELETE dbo.ProductTaxCodes WHERE TenantId = @tid AND ProductId = @productId`, { productId });
  await db.insertMany('ProductTaxCodes', codes.map((c) => ({ ProductId: productId, CountryCode: c.countryCode, TaxCode: c.taxCode })));
}
export const variantBySku = (db: Uow, sku: string) => db.one(`SELECT v.*, p.Title, p.TrackStock FROM dbo.ProductVariants v JOIN dbo.Products p ON p.TenantId = v.TenantId AND p.Id = v.ProductId WHERE v.TenantId = @tid AND (v.SKU = @sku OR v.Barcode = @sku) ORDER BY CASE WHEN v.SKU = @sku THEN 0 ELSE 1 END`, { sku });
export const hasHistory = async (db: Uow, variantId: number) => !!(await db.one(`SELECT TOP 1 1 x FROM dbo.StockBalances WHERE TenantId = @tid AND VariantId = @variantId AND (OnHand <> 0 OR Reserved <> 0 OR Damaged <> 0 OR InTransit <> 0)`, { variantId }));

/** Everything the till needs about a variant in one store. Filters by ids, exact code, or free text. */
export const sellable = (db: Uow, storeId: number, o: { ids?: number[]; code?: string; search?: string; categoryId?: number; limit?: number; all?: boolean; after?: number }) => db.q(`SELECT TOP (@lim) v.Id VariantId, v.ProductId, v.SKU, v.Barcode, v.Name, v.OptionValuesJson, v.Status, p.Status ProductStatus, p.Title, p.Unit, p.HsCode, p.TrackStock, p.ReturnableDays, p.ImageFileId, c.Path CategoryPath, c.Name CategoryName, pr.Price,
    ISNULL(tc.TaxCode, dt.Code) TaxCode, ISNULL(b.OnHand, 0) OnHand, ISNULL(b.OnHand - b.Reserved, 0) Available, vc.AvgCost
  FROM dbo.ProductVariants v JOIN dbo.Products p ON p.TenantId = v.TenantId AND p.Id = v.ProductId JOIN dbo.Categories c ON c.TenantId = p.TenantId AND c.Id = p.CategoryId
  JOIN dbo.Stores s ON s.TenantId = v.TenantId AND s.Id = @storeId JOIN dbo.LegalEntities e ON e.TenantId = s.TenantId AND e.Id = s.LegalEntityId
  LEFT JOIN dbo.ProductTaxCodes tc ON tc.TenantId = p.TenantId AND tc.ProductId = p.Id AND tc.CountryCode = e.CountryCode LEFT JOIN dbo.TaxCodes dt ON dt.TenantId = e.TenantId AND dt.CountryCode = e.CountryCode AND dt.IsDefault = 1
  LEFT JOIN dbo.StockBalances b ON b.TenantId = v.TenantId AND b.VariantId = v.Id AND b.WarehouseId = s.DefaultWarehouseId LEFT JOIN dbo.VariantCosts vc ON vc.TenantId = v.TenantId AND vc.LegalEntityId = e.Id AND vc.VariantId = v.Id ${PRICE}
  WHERE v.TenantId = @tid ${o.ids ? 'AND v.Id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))' : `AND v.Status = 'ACTIVE' AND p.Status = 'ACTIVE'`} ${o.code ? 'AND (v.Barcode = @code OR v.SKU = @code)' : ''} ${o.search ? 'AND (p.Title LIKE @s OR v.SKU LIKE @s OR v.Name LIKE @s OR v.Barcode = @exact)' : ''} ${o.categoryId ? 'AND c.Path LIKE @cat' : ''} ${o.after ? 'AND v.Id > @after' : ''} ORDER BY ${o.all ? 'v.Id' : 'p.Title, v.Id'}`,
  { storeId, lim: o.limit ?? 500, ids: o.ids && JSON.stringify(o.ids), code: o.code, s: o.search && `%${o.search}%`, exact: o.search, cat: o.categoryId && `%/${o.categoryId}/%`, after: o.after });

export const priceLists = (db: Uow) => db.q(`SELECT l.*, e.Name EntityName, e.CountryCode, s.Name StoreName FROM dbo.PriceLists l JOIN dbo.LegalEntities e ON e.TenantId = l.TenantId AND e.Id = l.LegalEntityId LEFT JOIN dbo.Stores s ON s.TenantId = l.TenantId AND s.Id = l.StoreId WHERE l.TenantId = @tid ORDER BY e.Name, l.IsDefault DESC, l.Name`);
export const priceHistory = (db: Uow, variantId: number) => db.q(`SELECT TOP 200 pp.*, l.Name ListName, l.CurrencyCode, u.Name CreatedByName FROM dbo.ProductPrices pp JOIN dbo.PriceLists l ON l.TenantId = pp.TenantId AND l.Id = pp.PriceListId LEFT JOIN dbo.Users u ON u.TenantId = pp.TenantId AND u.Id = pp.CreatedBy WHERE pp.TenantId = @tid AND pp.VariantId = @variantId ORDER BY pp.EffectiveFrom DESC, pp.Id DESC`, { variantId });
/** Cost, tax code and the nearest margin rule for a variant in an entity. */
export const pricingFacts = (db: Uow, entityId: number, variantIds: number[]) => db.q(`SELECT v.Id VariantId, v.SKU, p.Title, vc.AvgCost, ISNULL(tc.TaxCode, dt.Code) TaxCode, m.MinMarginPct FROM dbo.ProductVariants v JOIN dbo.Products p ON p.TenantId = v.TenantId AND p.Id = v.ProductId JOIN dbo.Categories c ON c.TenantId = p.TenantId AND c.Id = p.CategoryId
  JOIN dbo.LegalEntities e ON e.TenantId = v.TenantId AND e.Id = @entityId LEFT JOIN dbo.ProductTaxCodes tc ON tc.TenantId = p.TenantId AND tc.ProductId = p.Id AND tc.CountryCode = e.CountryCode LEFT JOIN dbo.TaxCodes dt ON dt.TenantId = e.TenantId AND dt.CountryCode = e.CountryCode AND dt.IsDefault = 1
  LEFT JOIN dbo.VariantCosts vc ON vc.TenantId = v.TenantId AND vc.LegalEntityId = @entityId AND vc.VariantId = v.Id OUTER APPLY (SELECT TOP 1 a.MinMarginPct FROM dbo.Categories a WHERE a.TenantId = c.TenantId AND a.MinMarginPct IS NOT NULL AND c.Path LIKE a.Path + '%' ORDER BY LEN(a.Path) DESC) m
  WHERE v.TenantId = @tid AND v.Id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`, { entityId, ids: JSON.stringify(variantIds) });
export const boughtTogether = (db: Uow, variantIds: number[], storeId: number) => db.q<{ variantId: number }>(`SELECT TOP 4 l2.VariantId, COUNT(DISTINCT l2.SaleId) n FROM dbo.SaleLines l1 JOIN dbo.SaleLines l2 ON l2.TenantId = l1.TenantId AND l2.SaleId = l1.SaleId JOIN dbo.Sales s ON s.TenantId = l1.TenantId AND s.Id = l1.SaleId
  WHERE l1.TenantId = @tid AND s.StoreId = @storeId AND s.BusinessDate >= DATEADD(DAY, -180, SYSUTCDATETIME()) AND l1.VariantId IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids)) AND l2.VariantId NOT IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids)) GROUP BY l2.VariantId HAVING COUNT(DISTINCT l2.SaleId) >= 2 ORDER BY n DESC`, { ids: JSON.stringify(variantIds), storeId });
