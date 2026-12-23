import { z } from 'zod';
import { storeOf, requirePerm } from '../../shared/context';
import { notFound } from '../../shared/errors';
import { amount, day, defineRoutes, id, optText, quantity, text } from '../../shared/http';
import { approval } from '../auth/auth.routes';
import { verifyApproval } from '../auth/auth.service';
import * as offline from './offline.service';
import * as orders from './orders.service';
import { price, quoteView } from './pricing.service';
import * as returns from './returns.service';
import * as repo from './sales.repo';
import * as svc from './sales.service';
import * as shifts from './shifts.service';
export const { router, route } = defineRoutes('');

const discount = z.object({ type: z.enum(['PERCENT', 'FIXED']), value: amount }).refine((d) => d.type === 'FIXED' || Number(d.value) <= 100, 'A percentage cannot exceed 100').nullish();
export const cart = z.object({ items: z.array(z.object({ variantId: id, quantity, unitPrice: amount.nullish(), discount })).min(1, 'Add at least one item').max(300), customerId: id.nullish(), coupons: z.array(z.string().max(30)).max(10).optional(), orderDiscount: discount,
  buyer: z.object({ name: optText(160), phone: optText(30), address: optText(400), taxRegNo: optText(40), region: optText(60) }).nullish(), jurisdictions: z.array(z.string().max(60)).max(10).nullish() });
export const payments = z.array(z.object({ method: z.string().max(30), amount, reference: optText(120) })).max(10);
const approve = (perm: 'pos.approve' | 'returns.approve') => async ({ ctx, body }: any) => (body.approval ? verifyApproval(ctx, body.approval, perm, storeOf(ctx)) : null);
const range = { from: day.optional(), to: day.optional() };

route({ method: 'post', path: '/sales/quote', tag: 'POS', summary: 'Price a cart: offers, tax, rounding and what needs approval', perm: ['pos.sell', 'orders.write'], body: cart, handler: async ({ db, ctx, body }) => quoteView(await price(db, storeOf(ctx), body)) });
route({ method: 'post', path: '/sales/checkout', tag: 'POS', summary: 'Complete a sale', perm: 'pos.sell', status: 201, idempotency: 'required', body: cart.extend({ terminalId: id, clientRef: z.string().regex(/^[\w-]{16,64}$/).optional(), payments, credit: z.boolean().optional(), note: optText(500), approval }), before: approve('pos.approve'), handler: ({ db, ctx, body: { approval: _, ...b }, pre }) => svc.createSale(db, storeOf(ctx), b, { approvedBy: pre }) });
route({ method: 'get', path: '/sales', tag: 'Sales', summary: 'Sales register', perm: 'sales.read', list: true, query: z.object({ ...range, storeId: id.optional(), cashierId: id.optional(), customerId: id.optional(), productId: id.optional(), channel: z.enum(['POS', 'ORDER', 'OFFLINE', 'API']).optional(), method: z.string().max(30).optional(), currency: z.string().length(3).optional(), status: z.enum(['COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED']).optional() }), handler: ({ db, query }) => repo.sales(db, query, db.inStores('s.StoreId', 'sales.read')) });
route({ method: 'get', path: '/sales/by-number', tag: 'Sales', summary: 'Find an invoice by its number', perm: ['returns.create', 'sales.read'], query: z.object({ number: text(40) }), handler: ({ db, query }) => svc.findByNumber(db, query.number) });
route({ method: 'get', path: '/sales/:id', tag: 'Sales', summary: 'One sale', perm: ['sales.read', 'pos.sell'], handler: ({ db, params }) => svc.sale(db, params.id) });
route({ method: 'post', path: '/sales/:id/print', tag: 'Sales', summary: 'Get the invoice to print. Later prints are marked as copies.', perm: ['sales.read', 'pos.sell'], handler: ({ db, params }) => svc.printSale(db, params.id) });

const lines = z.array(z.object({ saleLineId: id, quantity, condition: z.enum(['RESTOCK', 'DAMAGED', 'SCRAP']).default('RESTOCK') })).min(1).max(300);
route({ method: 'post', path: '/sales/:id/returns/preview', tag: 'Returns', summary: 'What a return would refund', perm: 'returns.create', body: z.object({ lines, refunds: payments.optional() }), handler: ({ db, params, body }) => returns.preview(db, params.id, body) });
route({ method: 'post', path: '/sales/:id/returns', tag: 'Returns', summary: 'Return items and refund', perm: 'returns.create', status: 201, idempotency: 'required', body: z.object({ lines, reason: text(300), refunds: payments.optional(), terminalId: id.nullish(), approval }), before: approve('returns.approve'), handler: ({ db, params, body, pre }) => returns.createReturn(db, params.id, body, pre) });
route({ method: 'get', path: '/returns', tag: 'Returns', summary: 'Returns', perm: ['sales.read', 'returns.create'], list: true, query: z.object({ ...range, storeId: id.optional(), customerId: id.optional(), status: z.enum(['PENDING', 'COMPLETED', 'REJECTED']).optional() }), handler: ({ db, query, ctx }) => repo.returns(db, query, db.inStores('r.StoreId', ctx.perms.has('sales.read') ? 'sales.read' : 'returns.create')) });
route({ method: 'get', path: '/returns/:id', tag: 'Returns', summary: 'One return, with its credit note', perm: ['sales.read', 'returns.create'], handler: ({ db, params }) => returns.returnDetail(db, params.id) });
route({ method: 'post', path: '/returns/:id/decision', tag: 'Returns', summary: 'Approve or reject a waiting return', perm: 'returns.approve', body: z.object({ approve: z.boolean(), terminalId: id.nullish(), note: optText(300) }), handler: ({ db, params, body }) => returns.decide(db, params.id, body) });

route({ method: 'get', path: '/orders', tag: 'Orders', summary: 'Orders', perm: 'orders.read', list: true, query: z.object({ ...range, storeId: id.optional(), customerId: id.optional(), channel: z.string().max(12).optional(), status: z.enum(['CONFIRMED', 'PACKED', 'SHIPPED', 'COMPLETED', 'CANCELLED']).optional() }), handler: ({ db, query }) => repo.orders(db, query, db.inStores('o.StoreId', 'orders.read')) });
export const orderBody = cart.extend({ customerId: id, fulfilment: z.enum(['PICKUP', 'DELIVERY']).default('PICKUP'), contactName: optText(160), contactPhone: optText(30), address: optText(400), promisedAt: day.nullish(), note: optText(500), payments: payments.optional(), terminalId: id.nullish() });
route({ method: 'post', path: '/orders', tag: 'Orders', summary: 'Create an order and reserve its stock', perm: 'orders.write', status: 201, idempotency: 'required', body: orderBody.extend({ approval }), before: approve('pos.approve'), handler: ({ db, ctx, body: { approval: _, ...b }, pre }) => orders.createOrder(db, storeOf(ctx), b, pre) });
route({ method: 'get', path: '/orders/:id', tag: 'Orders', summary: 'One order', perm: 'orders.read', handler: ({ db, params }) => orders.detail(db, params.id) });
route({ method: 'post', path: '/orders/:id/payments', tag: 'Orders', summary: 'Take a payment for an order', perm: 'orders.write', status: 201, idempotency: 'required', body: z.object({ payments: payments.min(1), terminalId: id.nullish() }), handler: ({ db, params, body }) => orders.pay(db, params.id, body) });
route({ method: 'post', path: '/orders/:id/actions', tag: 'Orders', summary: 'Pack, ship, complete or cancel', perm: 'orders.write', body: z.object({ action: z.enum(['pack', 'ship', 'complete', 'cancel']), payments: payments.optional(), terminalId: id.nullish(), courier: optText(80), trackingNo: optText(80), note: optText(300) }), handler: ({ db, params, body }) => orders.act(db, params.id, body) });

route({ method: 'get', path: '/shifts', tag: 'Shifts', summary: 'Shifts', perm: 'shifts.manage', list: true, query: z.object({ status: z.enum(['OPEN', 'CLOSED']).optional(), storeId: id.optional() }), handler: ({ db, query }) => repo.shifts(db, query, db.inStores('s.StoreId', 'shifts.manage')) });
route({ method: 'get', path: '/shifts/current', tag: 'Shifts', summary: 'The shift open on a terminal', perm: 'pos.sell', query: z.object({ terminalId: id }), handler: ({ db, query }) => shifts.current(db, query.terminalId) });
route({ method: 'post', path: '/shifts', tag: 'Shifts', summary: 'Open a shift', perm: 'pos.sell', status: 201, body: z.object({ terminalId: id, openingCash: amount }), handler: ({ db, body }) => shifts.open(db, body) });
route({ method: 'get', path: '/shifts/:id', tag: 'Shifts', summary: 'X report (open) or Z report (closed)', perm: ['pos.sell', 'shifts.manage'], handler: ({ db, params }) => shifts.report(db, params.id) });
route({ method: 'post', path: '/shifts/:id/cash', tag: 'Shifts', summary: 'Pay in, pay out or bank drop', perm: 'pos.sell', status: 201, body: z.object({ type: z.enum(['PAY_IN', 'PAY_OUT', 'BANK_DROP']), amount, reason: text(200) }), handler: ({ db, params, body }) => shifts.cashMovement(db, params.id, body) });
route({ method: 'post', path: '/shifts/:id/close', tag: 'Shifts', summary: 'Count the drawer and close', perm: 'pos.sell', body: z.object({ countedCash: amount, denominations: z.record(z.string(), z.number().int().min(0)).nullish(), note: optText(500) }), handler: ({ db, params, body }) => shifts.close(db, params.id, body) });

route({ method: 'get', path: '/held-carts', tag: 'POS', summary: 'Carts on hold in this store', perm: 'pos.sell', handler: ({ db, ctx }) => { requirePerm(ctx, 'pos.sell', storeOf(ctx)); return repo.held(db, storeOf(ctx)); } });
route({ method: 'post', path: '/held-carts', tag: 'POS', summary: 'Put a cart on hold', perm: 'pos.sell', status: 201, body: z.object({ label: text(80), cart: z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length < 100_000, 'Cart is too large') }), handler: async ({ db, ctx, body }) => { requirePerm(ctx, 'pos.sell', storeOf(ctx)); return { id: await db.insert('HeldCarts', { StoreId: storeOf(ctx), Label: body.label, CartJson: JSON.stringify(body.cart), UserId: ctx.userId, UserName: ctx.userName }) }; } });
route({ method: 'delete', path: '/held-carts/:id', tag: 'POS', summary: 'Remove a cart from hold (also when resuming it)', perm: 'pos.sell', handler: async ({ db, ctx, params }) => { requirePerm(ctx, 'pos.sell', storeOf(ctx)); if (!await repo.dropHeld(db, params.id, storeOf(ctx))) throw notFound('Held cart'); } });

// Selling without a connection
route({ method: 'post', path: '/pos/offline', tag: 'POS', summary: 'Get what a till needs to sell offline, and claim its invoice series for this device', perm: 'pos.sell', body: z.object({ terminalId: id, deviceId: z.string().regex(/^[\w-]{16,64}$/), takeOver: z.boolean().optional() }), handler: ({ db, ctx, body }) => offline.prepare(db, storeOf(ctx), body) });
const offlineSale = z.object({ clientRef: z.string().regex(/^[\w-]{16,64}$/), terminalId: id, number: text(40), seq: z.number().int().min(1).max(1e9), generation: z.number().int().min(1).max(9999), soldAt: z.iso.datetime(), total: amount, cashierId: id, offerIds: z.array(id).max(20).default([]), payments, note: optText(500),
  items: z.array(z.object({ variantId: id, quantity, unitPrice: amount, discount })).min(1).max(300), customerId: id.nullish(), orderDiscount: discount, buyer: cart.shape.buyer });
// The work happens in `before`, because a sale that cannot be booked is rolled back and then kept in a second transaction.
route({ method: 'post', path: '/pos/offline/sales', tag: 'POS', summary: 'Send a sale that was made offline. Safe to repeat.', perm: 'pos.sell', body: offlineSale, before: ({ ctx, body }) => offline.sync(ctx, body), handler: async ({ pre }) => pre });
route({ method: 'get', path: '/sync-exceptions', tag: 'Sales', summary: 'Offline sales that need a manager', perm: 'shifts.manage', list: true, query: z.object({ status: z.enum(['OPEN', 'RESOLVED']).optional(), type: z.string().max(20).optional(), storeId: id.optional() }), handler: ({ db, query }) => repo.syncExceptions(db, query, db.inStores('x.StoreId', 'shifts.manage')) });
route({ method: 'get', path: '/sync-exceptions/:id', tag: 'Sales', summary: 'One exception, with the sale as the till sent it', perm: 'shifts.manage', handler: ({ db, params }) => offline.exception(db, params.id) });
route({ method: 'post', path: '/sync-exceptions/:id/resolve', tag: 'Sales', summary: 'Mark an exception as dealt with', perm: 'shifts.manage', body: z.object({ note: text(500) }), handler: ({ db, params, body }) => offline.resolve(db, params.id, body.note) });
route({ method: 'post', path: '/sync-exceptions/:id/retry', tag: 'Sales', summary: 'Try again to record a held sale', perm: 'shifts.manage', before: ({ ctx, params }) => offline.retry(ctx, params.id), handler: async ({ pre }) => pre });
