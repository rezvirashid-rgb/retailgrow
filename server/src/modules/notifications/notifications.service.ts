import type { Permission } from '@rf/shared';
import { on } from '../../jobs/registry';
import { withTenant, type Uow } from '../../shared/uow';
import * as repo from './notifications.repo';

export const TYPES = { APPROVAL: 'Something waits for my approval', FOLLOW_UP: 'Follow-ups assigned to me or due', COMPLAINT: 'Complaints assigned to me or past their deadline', STOCK: 'Low stock, transfers and counts', CASH: 'Shifts closed with a cash difference', ORDER: 'New orders', SYSTEM: 'Integrations, offline sales and other system messages' } as const;
export type NoticeType = keyof typeof TYPES;
export interface Notice { type: NoticeType; title: string; body?: string | null; link?: string | null; /** Sending the same key to the same person twice has no effect, so jobs can safely repeat. */ key: string }
export async function notify(db: Uow, userIds: (number | null | undefined)[], n: Notice) {
  const ids = [...new Set(userIds.filter((x): x is number => !!x))]; if (!ids.length) return;
  for (const p of await repo.preference(db, ids, n.type)) {
    if (!p.inApp && !p.byEmail) continue;
    const fresh = await repo.add(db, { userId: p.userId, type: n.type, title: n.title.slice(0, 200), body: n.body?.slice(0, 500) ?? null, link: n.link ?? null, key: n.key, read: !p.inApp });
    if (fresh && p.byEmail) await db.emit('email.system', { to: p.address, subject: n.title, text: [n.body, n.link].filter(Boolean).join('\n\n') || n.title });
  }
}
export const notifyHolders = async (db: Uow, perm: Permission, storeId: number | null, n: Notice, except?: number | null) => notify(db, (await repo.holders(db, perm, storeId)).filter((x) => x !== except), n);

/** Turns business events into messages for the people who must act on them. */
const event = (topic: string, table: string | null, idKey: string, perm: Permission, type: NoticeType, title: (d: any, p: any) => string, link: string, when: (d: any, p: any) => boolean = () => true) => on(topic, (ctx, p) => withTenant(ctx, async (db) => {
  const d = table ? await db.find<any>(table, p[idKey]) : p; if (!d || !when(d, p)) return;
  await notifyHolders(db, perm, p.storeId ?? d.storeId ?? null, { type, title: title(d, p), link: `${link}/${p[idKey]}`, key: `${topic}:${p[idKey]}` }, d.createdBy);
}));
event('return.pending', 'Returns', 'returnId', 'returns.approve', 'APPROVAL', (d) => `Return ${d.requestNo} needs approval`, '/returns', (d) => d.status === 'PENDING');
event('po.pending', 'PurchaseOrders', 'orderId', 'purchases.approve', 'APPROVAL', (d) => `Purchase order ${d.number} needs approval`, '/purchase-orders', (d) => d.status === 'PENDING');
event('bill.held', 'SupplierInvoices', 'invoiceId', 'purchases.approve', 'APPROVAL', (d) => `Supplier invoice ${d.supplierInvoiceNo} does not match its order`, '/supplier-invoices', (d) => d.status === 'HELD');
event('expense.pending', 'Expenses', 'expenseId', 'expenses.approve', 'APPROVAL', (d) => `Expense ${d.number} needs approval`, '/expenses', (d) => d.status === 'PENDING');
event('transfer.requested', 'StockTransfers', 'transferId', 'stock.transfer_approve', 'APPROVAL', (d) => `Transfer ${d.number} needs approval`, '/transfers', (d) => d.status === 'REQUESTED');
event('transfer.dispatched', 'StockTransfers', 'transferId', 'stock.transfer', 'STOCK', (d) => `Transfer ${d.number} is on its way to you`, '/transfers');
event('transfer.discrepancy', 'StockTransfers', 'transferId', 'stock.approve', 'STOCK', (d) => `Transfer ${d.number} arrived with goods missing or damaged`, '/transfers');
event('count.review', 'StockCounts', 'countId', 'stock.approve', 'APPROVAL', (d) => `Stock count ${d.number} is ready for review`, '/stock-counts', (d) => d.status === 'REVIEW');
event('shift.closed', 'Shifts', 'shiftId', 'shifts.manage', 'CASH', (d) => `${d.userName}'s shift closed with a cash difference of ${Number(d.variance)}`, '/shifts', (d) => Number(d.variance) !== 0);
on('sale.exception', (ctx, p) => withTenant(ctx, (db) => notifyHolders(db, 'shifts.manage', p.storeId, { type: 'SYSTEM', title: p.types.includes('REJECTED') ? `Offline sale ${p.number} could not be recorded` : `Offline sale ${p.number} needs a look`, link: '/offline-sales', key: `sale.exception:${p.ref}:${p.types.join()}` })));
event('order.created', 'Orders', 'orderId', 'orders.write', 'ORDER', (d) => `New order ${d.number}`, '/orders', (d) => d.channel !== 'STORE');
