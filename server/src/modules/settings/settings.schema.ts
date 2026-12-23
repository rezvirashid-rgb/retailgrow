import { z } from 'zod';
import { amount } from '../../shared/http';
/** Tenant-wide rules. Missing values fall back to these defaults, so new settings never need a data migration. */
export const tenantSettings = z.object({
  duplicateMatch: z.object({ phone: z.boolean().default(true), email: z.boolean().default(true), action: z.enum(['BLOCK', 'WARN']).default('WARN') }).prefault({}),
  returns: z.object({ windowDays: z.number().int().min(0).max(3650).default(30), approvalAbove: amount.default('5000'), cashNeedsApproval: z.boolean().default(false) }).prefault({}),
  pos: z.object({ requireShift: z.boolean().default(true), maxDiscountPct: z.number().min(0).max(100).default(10), blockBelowMinMargin: z.boolean().default(true), cashVarianceAlert: amount.default('100') }).prefault({}),
  stock: z.object({ lowStockDefault: amount.default('5'), adjustmentApprovalAbove: amount.default('10000'), orderHoldHours: z.number().int().min(1).max(720).default(72) }).prefault({}),
  purchasing: z.object({ approvalAbove: amount.default('0'), matchTolerancePct: z.number().min(0).max(100).default(1), overReceiptPct: z.number().min(0).max(100).default(0) }).prefault({}),
  expenses: z.object({ approvalAbove: amount.default('0') }).prefault({}),
  crm: z.object({ inactiveAfterDays: z.number().int().min(1).max(3650).default(90), slaHours: z.object({ LOW: z.number().default(72), MEDIUM: z.number().default(48), HIGH: z.number().default(24), CRITICAL: z.number().default(4) }).prefault({}) }).prefault({}),
  marketing: z.object({ attributionDays: z.number().int().min(1).max(90).default(7), maxPerCustomerPerDay: z.number().int().min(1).max(20).default(2), unsubscribeFooter: z.string().max(200).default('Reply STOP to unsubscribe'), quietFrom: z.number().int().min(0).max(23).nullable().default(21), quietUntil: z.number().int().min(0).max(23).default(8) }).prefault({}),
  retention: z.object({ webhookDays: z.number().int().min(7).max(3650).default(90), notificationDays: z.number().int().min(7).max(3650).default(90) }).prefault({}),
  reportingCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null),
}).prefault({});
export type TenantSettings = z.infer<typeof tenantSettings>;
