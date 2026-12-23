import { z } from 'zod';
import { amount, defineRoutes, id, rowVer, text } from '../../shared/http';
import * as repo from './promotions.repo';
import * as svc from './promotions.service';
export const { router, route } = defineRoutes('/coupons');
const when = z.string().datetime({ offset: true });
const fields = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, 'Use 3 to 30 letters, digits, - or _'), name: text(120), isAutomatic: z.boolean(), type: z.enum(['PERCENT', 'FIXED']), value: amount, maxDiscount: amount.nullish(), minBasket: amount.nullish(), currencyCode: z.string().length(3).nullish(), startsAt: when, endsAt: when.nullish(),
  usageCap: z.coerce.number().int().min(1).nullish(), perCustomerCap: z.coerce.number().int().min(1).nullish(), customerGroupId: id.nullish(), storeId: id.nullish(), scope: z.enum(['ALL', 'PRODUCT', 'CATEGORY']), scopeIds: z.array(id).max(500), stackable: z.boolean(), rowVer });
const coupon = fields.partial({ isAutomatic: true, scope: true, scopeIds: true, stackable: true }).superRefine((c, x) => {
  const bad = (path: string, message: string) => x.addIssue({ code: 'custom', path: [path], message });
  if (Number(c.value) <= 0) bad('value', 'Enter a value above zero'); if (c.type === 'PERCENT' && Number(c.value) > 100) bad('value', 'A percentage cannot exceed 100');
  if ((c.type === 'FIXED' || c.maxDiscount || c.minBasket) && !c.currencyCode) bad('currencyCode', 'Choose the currency these amounts are in');
  if (c.endsAt && new Date(c.endsAt) <= new Date(c.startsAt)) bad('endsAt', 'The end must be after the start');
  if (c.scope && c.scope !== 'ALL' && !c.scopeIds?.length) bad('scopeIds', 'Choose at least one');
});
route({ method: 'get', path: '/', tag: 'Discounts', summary: 'Offers and coupons', perm: ['catalog.read', 'coupons.write'], list: true, query: z.object({ status: z.enum(['DRAFT', 'PENDING', 'APPROVED', 'PAUSED', 'ARCHIVED']).optional() }), handler: ({ db, query }) => repo.list(db, query) });
route({ method: 'post', path: '/', tag: 'Discounts', summary: 'Create an offer or coupon', perm: 'coupons.write', status: 201, body: coupon, handler: ({ db, body }) => svc.save(db, null, body) });
route({ method: 'put', path: '/:id', tag: 'Discounts', summary: 'Edit a draft', perm: 'coupons.write', body: coupon, handler: ({ db, body, params }) => svc.save(db, params.id, body) });
route({ method: 'post', path: '/:id/actions', tag: 'Discounts', summary: 'Submit, approve, reject, pause, resume or archive', perm: ['coupons.write', 'coupons.approve'], body: z.object({ action: z.enum(['submit', 'approve', 'reject', 'pause', 'resume', 'archive']) }), handler: ({ db, body, params }) => svc.act(db, params.id, body.action) });
