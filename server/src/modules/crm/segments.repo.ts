import { z } from 'zod';
import type { Params } from '../../shared/uow';

const num = z.coerce.number().min(0).max(1e11), idv = z.coerce.number().int().positive();
export const rule = z.discriminatedUnion('field', [
  z.object({ field: z.enum(['orders', 'daysSincePurchase', 'daysSinceJoined']), op: z.enum(['gte', 'lte', 'eq']), value: num }),
  z.object({ field: z.enum(['spent', 'averageOrder']), op: z.enum(['gte', 'lte']), value: num, currency: z.string().regex(/^[A-Z]{3}$/) }),
  z.object({ field: z.literal('birthdayWithinDays'), op: z.literal('lte').default('lte'), value: z.coerce.number().int().min(0).max(60) }),
  z.object({ field: z.enum(['boughtCategory', 'boughtProduct', 'homeStore']), op: z.enum(['is', 'isNot']), value: idv, withinDays: z.coerce.number().int().min(1).max(3650).optional() }),
  z.object({ field: z.enum(['tag', 'source', 'rfm', 'city']), op: z.enum(['is', 'isNot']), value: z.string().trim().min(1).max(80) }),
  z.object({ field: z.literal('consent'), op: z.enum(['is', 'isNot']), value: z.enum(['EMAIL', 'SMS', 'WHATSAPP']) }),
]);
export const rules = z.object({ match: z.enum(['ALL', 'ANY']).default('ALL'), rules: z.array(rule).min(1, 'Add at least one rule').max(20) });
export type SegmentRules = z.infer<typeof rules>;
const OPS = { gte: '>=', lte: '<=', eq: '=' } as const;

/** Compiles rules to a SQL condition. Field names and operators come from fixed lists; every value is a parameter. */
export function compile(r: SegmentRules): { where: string; params: Params } {
  const params: Params = {}, stat = (expr: string, extra = '') => `(SELECT ${expr} FROM dbo.CustomerStats k WHERE k.TenantId = c.TenantId AND k.CustomerId = c.Id${extra})`;
  const parts = r.rules.map((x, n) => {
    const v = `@r${n}`, not = (sql: string) => (x.op === 'isNot' ? `NOT ${sql}` : sql); params[`r${n}`] = x.value;
    switch (x.field) {
      case 'orders': return `ISNULL(${stat('SUM(k.Orders)')}, 0) ${OPS[x.op]} ${v}`;
      // Someone who never bought is not "inactive": they have no last purchase to count from.
      case 'daysSincePurchase': return `DATEDIFF(DAY, ${stat('MAX(k.LastAt)')}, SYSUTCDATETIME()) ${OPS[x.op]} ${v}`;
      case 'daysSinceJoined': return `DATEDIFF(DAY, c.CreatedAt, SYSUTCDATETIME()) ${OPS[x.op]} ${v}`;
      case 'spent': params[`c${n}`] = x.currency; return `ISNULL(${stat('SUM(k.Spent)', ` AND k.CurrencyCode = @c${n}`)}, 0) ${OPS[x.op]} ${v}`;
      case 'averageOrder': params[`c${n}`] = x.currency; return `${stat('SUM(k.Spent) / NULLIF(SUM(k.Orders), 0)', ` AND k.CurrencyCode = @c${n}`)} ${OPS[x.op]} ${v}`;
      case 'birthdayWithinDays': return `c.BirthDate IS NOT NULL AND DATEDIFF(DAY, CAST(SYSUTCDATETIME() AS DATE), DATEADD(YEAR, DATEDIFF(YEAR, c.BirthDate, SYSUTCDATETIME()) + CASE WHEN DATEADD(YEAR, DATEDIFF(YEAR, c.BirthDate, SYSUTCDATETIME()), c.BirthDate) < CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END, c.BirthDate)) <= ${v}`;
      case 'boughtProduct': case 'boughtCategory': {
        const recent = x.withinDays ? ` AND s.SoldAt >= DATEADD(DAY, -@d${n}, SYSUTCDATETIME())` : ''; if (x.withinDays) params[`d${n}`] = x.withinDays;
        const on = x.field === 'boughtProduct' ? `l.ProductId = ${v}` : `EXISTS (SELECT 1 FROM dbo.Products p JOIN dbo.Categories g ON g.TenantId = p.TenantId AND g.Id = p.CategoryId WHERE p.TenantId = l.TenantId AND p.Id = l.ProductId AND g.Path LIKE CONCAT('%/', ${v}, '/%'))`;
        return not(`EXISTS (SELECT 1 FROM dbo.Sales s JOIN dbo.SaleLines l ON l.TenantId = s.TenantId AND l.SaleId = s.Id WHERE s.TenantId = c.TenantId AND s.CustomerId = c.Id${recent} AND ${on})`);
      }
      case 'homeStore': return x.op === 'is' ? `c.HomeStoreId = ${v}` : `(c.HomeStoreId IS NULL OR c.HomeStoreId <> ${v})`;
      case 'tag': return not(`EXISTS (SELECT 1 FROM OPENJSON(c.TagsJson) t WHERE t.value = ${v})`);
      case 'source': return x.op === 'is' ? `c.Source = ${v}` : `c.Source <> ${v}`;
      case 'rfm': return not(`EXISTS (SELECT 1 FROM dbo.CustomerStats k WHERE k.TenantId = c.TenantId AND k.CustomerId = c.Id AND k.Rfm = ${v})`);
      case 'city': return not(`EXISTS (SELECT 1 FROM dbo.CustomerAddresses a WHERE a.TenantId = c.TenantId AND a.CustomerId = c.Id AND a.City = ${v})`);
      case 'consent': return not(`EXISTS (SELECT 1 FROM dbo.CustomerConsents o WHERE o.TenantId = c.TenantId AND o.CustomerId = c.Id AND o.Channel = ${v} AND o.Granted = 1)`);
    }
  });
  return { where: parts.map((p) => `(${p})`).join(r.match === 'ALL' ? ' AND ' : ' OR '), params };
}
