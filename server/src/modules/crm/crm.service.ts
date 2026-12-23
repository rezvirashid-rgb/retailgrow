import { every } from '../../jobs/registry';
import { can, requirePerm } from '../../shared/context';
import { badRequest, forbidden, rule } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import { fileUrl } from '../files/files.service';
import { notify, notifyHolders } from '../notifications/notifications.service';
import * as purchases from '../purchases/purchases.repo';
import * as sales from '../sales/sales.repo';
import { getSettings } from '../settings/settings.service';
import * as repo from './crm.repo';
import { compile, rules, type SegmentRules } from './segments.repo';

// Follow-ups ----------------------------------------------------------------------------------------------------------
export interface FollowUpInput { title: string; notes?: string | null; customerId?: number | null; relatedType?: 'ORDER' | 'COMPLAINT' | 'SALE' | null; relatedId?: number | null; ownerId?: number; dueAt: string; remindAt?: string | null; priority?: string }
export const seesAll = (db: Uow) => can(db.ctx, 'followups.all');
async function ownTask(db: Uow, id: number) { const f = await db.get('FollowUps', id, 'Follow-up'); if (f.ownerId !== db.ctx.userId && f.createdBy !== db.ctx.userId && !seesAll(db)) throw forbidden('This follow-up belongs to someone else'); return f; }
async function related(db: Uow, i: Partial<FollowUpInput>): Promise<Row | null> {
  if (!i.relatedType !== !i.relatedId) throw badRequest('Choose the related record');
  return i.relatedId ? db.get({ ORDER: 'Orders', COMPLAINT: 'Complaints', SALE: 'Sales' }[i.relatedType!], i.relatedId, 'Related record') : null;
}
export async function createFollowUp(db: Uow, i: FollowUpInput, previousId?: number) {
  const ownerId = i.ownerId ?? db.ctx.userId!; if (ownerId !== db.ctx.userId && !seesAll(db)) throw forbidden('You can only add follow-ups for yourself');
  let customerId = i.customerId; if (customerId) await db.get('Customers', customerId, 'Customer');
  const linked = await related(db, i); customerId ??= linked?.customerId;
  if ((await db.get('Users', ownerId, 'Person')).status !== 'ACTIVE') throw rule('INACTIVE_USER', 'That person’s login is not active');
  const id = await db.insert('FollowUps', { Title: i.title, Notes: i.notes, CustomerId: customerId, RelatedType: i.relatedType, RelatedId: i.relatedId, OwnerId: ownerId, DueAt: new Date(i.dueAt), RemindAt: i.remindAt ? new Date(i.remindAt) : null, Priority: i.priority ?? 'MEDIUM', PreviousId: previousId, CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName });
  await db.audit('CREATE', 'FollowUps', id, { after: i }); if (ownerId !== db.ctx.userId) await notify(db, [ownerId], { type: 'FOLLOW_UP', title: `${db.ctx.userName} gave you a follow-up: ${i.title}`, link: `/follow-ups/${id}`, key: `followup:new:${id}` });
  return { id };
}
export async function updateFollowUp(db: Uow, id: number, i: Partial<FollowUpInput> & { rowVer?: string | null }) {
  const f = await ownTask(db, id); if (f.status !== 'OPEN') throw rule('CLOSED', 'This follow-up is already closed'); if (i.ownerId && i.ownerId !== f.ownerId && !seesAll(db)) throw forbidden('Only a manager can reassign follow-ups');
  if (i.customerId) await db.get('Customers', i.customerId, 'Customer'); await related(db, i);
  await db.update('FollowUps', id, { Title: i.title, Notes: i.notes, CustomerId: i.customerId, RelatedType: i.relatedType, RelatedId: i.relatedId, OwnerId: i.ownerId, DueAt: i.dueAt && new Date(i.dueAt), RemindAt: i.remindAt === undefined ? undefined : i.remindAt && new Date(i.remindAt), RemindedAt: i.dueAt || i.remindAt ? null : undefined, Priority: i.priority }, i.rowVer);
  await db.audit('UPDATE', 'FollowUps', id, { before: f, after: i }); if (i.ownerId && i.ownerId !== f.ownerId) await notify(db, [i.ownerId], { type: 'FOLLOW_UP', title: `A follow-up was passed to you: ${f.title}`, link: `/follow-ups/${id}`, key: `followup:owner:${id}:${i.ownerId}:${Date.now()}` });
}
export async function closeFollowUp(db: Uow, id: number, i: { action: 'done' | 'cancel'; outcome: string; next?: FollowUpInput | null }) {
  await ownTask(db, id); await db.transition('FollowUps', id, ['OPEN'], i.action === 'done' ? 'DONE' : 'CANCELLED', { Outcome: i.outcome, CompletedAt: new Date() }, i.outcome);
  const f = await db.get('FollowUps', id), next = i.next ? await createFollowUp(db, { customerId: f.customerId, relatedType: f.relatedType, relatedId: f.relatedId, ownerId: f.ownerId, ...i.next }, id) : null;
  return { status: f.status, nextId: next?.id ?? null };
}
export async function followUp(db: Uow, id: number) { const f = await ownTask(db, id); return { ...f, ownerName: (await db.get('Users', f.ownerId)).name, customer: f.customerId ? await db.find<Row>('Customers', f.customerId).then((c) => ({ id: c!.id, name: c!.name, phone: c!.phone })) : null, history: await sales.history(db, 'FollowUps', id) }; }

// Complaints ----------------------------------------------------------------------------------------------------------
export async function createComplaint(db: Uow, storeId: number, i: { customerId: number; saleId?: number | null; category: string; severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; subject: string; description: string; assigneeId?: number | null; fileIds?: number[] }) {
  requirePerm(db.ctx, 'complaints.manage', storeId); await db.get('Customers', i.customerId, 'Customer');
  if (i.saleId && (await db.get('Sales', i.saleId, 'Sale')).customerId !== i.customerId) throw rule('WRONG_CUSTOMER', 'That invoice belongs to another customer');
  const sla = new Date(Date.now() + (await getSettings(db)).crm.slaHours[i.severity] * 3600e3);
  const id = await db.insert('Complaints', { Number: await db.nextNumber('CMP'), StoreId: storeId, CustomerId: i.customerId, SaleId: i.saleId, Category: i.category, Severity: i.severity, Subject: i.subject, Description: i.description, AssigneeId: i.assigneeId, SlaDueAt: sla, CreatedBy: db.ctx.userId, CreatedByName: db.ctx.userName });
  await db.history('Complaints', id, null, 'OPEN'); for (const f of i.fileIds ?? []) await purchases.claimFile(db, f, 'Complaints', id);
  await db.audit('CREATE', 'Complaints', id, { after: i, storeId }); const c = await db.get('Complaints', id), n = { type: 'COMPLAINT' as const, title: `${i.severity === 'CRITICAL' ? 'Critical complaint' : 'New complaint'} ${c.number}: ${i.subject}`, link: `/complaints/${id}`, key: `complaint:new:${id}` };
  if (i.assigneeId) await notify(db, [i.assigneeId].filter((x) => x !== db.ctx.userId), n); else await notifyHolders(db, 'complaints.manage', storeId, n, db.ctx.userId);
  return { id, number: c.number };
}
async function ticket(db: Uow, id: number) { const c = await db.get('Complaints', id, 'Complaint'); requirePerm(db.ctx, 'complaints.manage', c.storeId); return c; }
const FLOW: Record<string, string[]> = { IN_PROGRESS: ['OPEN', 'WAITING', 'RESOLVED'], WAITING: ['OPEN', 'IN_PROGRESS'], RESOLVED: ['OPEN', 'IN_PROGRESS', 'WAITING'], CLOSED: ['RESOLVED'] };
export async function moveComplaint(db: Uow, id: number, i: { status: string; note?: string | null; rating?: number | null; feedback?: string | null }) {
  const c = await ticket(db, id); if (i.status === 'RESOLVED' && !i.note) throw rule('NOTE_REQUIRED', 'Say how the complaint was resolved');
  await db.transition('Complaints', id, FLOW[i.status], i.status, i.status === 'RESOLVED' ? { Resolution: i.note, ResolvedAt: new Date() } : i.status === 'CLOSED' ? { Rating: i.rating ?? c.rating, Feedback: i.feedback ?? c.feedback } : i.status === 'IN_PROGRESS' ? { ResolvedAt: null } : {}, i.note); await db.audit('STATUS', 'Complaints', id, { after: i, storeId: c.storeId }); return { status: i.status };
}
export async function editComplaint(db: Uow, id: number, i: { assigneeId?: number | null; severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; category?: string; fileIds?: number[]; rowVer?: string | null }) {
  const c = await ticket(db, id); if (c.status === 'CLOSED') throw rule('CLOSED', 'This complaint is closed');
  // A new severity restarts the promise from when the complaint was made, not from now.
  const sla = i.severity && i.severity !== c.severity ? new Date(new Date(c.createdAt).getTime() + (await getSettings(db)).crm.slaHours[i.severity] * 3600e3) : undefined;
  await db.update('Complaints', id, { AssigneeId: i.assigneeId, Severity: i.severity, Category: i.category, SlaDueAt: sla, BreachNotifiedAt: sla ? null : undefined }, i.rowVer); for (const f of i.fileIds ?? []) await purchases.claimFile(db, f, 'Complaints', id);
  await db.audit('UPDATE', 'Complaints', id, { before: c, after: i, storeId: c.storeId }); if (i.assigneeId && i.assigneeId !== c.assigneeId) await notify(db, [i.assigneeId].filter((x) => x !== db.ctx.userId), { type: 'COMPLAINT', title: `Complaint ${c.number} was assigned to you`, body: c.subject, link: `/complaints/${id}`, key: `complaint:assign:${id}:${i.assigneeId}:${Date.now()}` });
}
export async function complaint(db: Uow, id: number) { const c = await ticket(db, id), cust = await db.get('Customers', c.customerId); return { ...c, customer: { id: cust.id, name: cust.name, phone: cust.phone, email: cust.email }, assigneeName: c.assigneeId ? (await db.get('Users', c.assigneeId)).name : null, saleNumber: c.saleId ? (await db.get('Sales', c.saleId)).number : null, breached: (c.resolvedAt ? new Date(c.resolvedAt) : new Date()) > new Date(c.slaDueAt), files: (await purchases.files(db, 'Complaints', id)).map((f) => ({ ...f, url: fileUrl(db.ctx.tenantId, f.id) })), history: await sales.history(db, 'Complaints', id) }; }

// Groups --------------------------------------------------------------------------------------------------------------
export async function saveGroup(db: Uow, id: number | null, i: { name: string; description?: string | null; type?: 'STATIC' | 'DYNAMIC'; rules?: SegmentRules | null; rowVer?: string | null }) {
  const cur = id ? await db.get('CustomerGroups', id, 'Group') : null, type = cur?.type ?? i.type ?? 'STATIC'; if (type === 'DYNAMIC' && !i.rules) throw badRequest('Add at least one rule');
  const row = { Name: i.name, Description: i.description, RulesJson: type === 'DYNAMIC' ? JSON.stringify(i.rules) : null };
  if (id) await db.update('CustomerGroups', id, row, i.rowVer); else id = await db.insert('CustomerGroups', { ...row, Type: type });
  if (type === 'DYNAMIC') await recalc(db, id, i.rules!); await db.audit(cur ? 'UPDATE' : 'CREATE', 'CustomerGroups', id, { before: cur, after: i }); return { id };
}
const recalc = (db: Uow, id: number, r: SegmentRules) => { const { where, params } = compile(r); return repo.recalculate(db, id, where, params); };
export async function refreshGroup(db: Uow, id: number) { const g = await db.get('CustomerGroups', id, 'Group'); if (g.type === 'DYNAMIC') await recalc(db, id, rules.parse(g.rules)); return { memberCount: (await db.get('CustomerGroups', id)).memberCount }; }
export async function refreshGroups(db: Uow) { for (const g of await repo.dynamicGroups(db)) await recalc(db, g.id, rules.parse(g.rules)); }
export async function previewGroup(db: Uow, r: SegmentRules) { const { where, params } = compile(r); return { count: await repo.countMatching(db, where, params), sample: await repo.sampleMatching(db, where, params) }; }
export async function members(db: Uow, id: number, i: { add?: number[]; remove?: number[] }) { const g = await db.get('CustomerGroups', id, 'Group'); if (g.type !== 'STATIC') throw rule('DYNAMIC_GROUP', 'Rules decide who is in this group'); if (i.add?.length) await repo.addMembers(db, id, i.add); if (i.remove?.length) await repo.removeMembers(db, id, i.remove); await repo.touch(db, id); await db.audit('MEMBERS', 'CustomerGroups', id, { after: i }); }
export async function archiveGroup(db: Uow, id: number) { const g = await db.get('CustomerGroups', id, 'Group'); await db.update('CustomerGroups', id, { Status: 'ARCHIVED', Name: `${g.name.slice(0, 85)} (${id})` }); await db.audit('ARCHIVE', 'CustomerGroups', id, { before: g }); }

export async function timeline(db: Uow, id: number, q: { before?: string; limit: number }) { await db.get('Customers', id, 'Customer'); const items = await repo.timeline(db, id, { before: q.before ?? null, limit: q.limit, sales: can(db.ctx, 'sales.read') || can(db.ctx, 'pos.sell'), money: can(db.ctx, 'finance.read'), service: can(db.ctx, 'complaints.manage') }); return { items, next: items.length === q.limit ? items[items.length - 1].at : null }; }
export async function insights(db: Uow, id: number) { await db.get('Customers', id, 'Customer'); return { stats: await repo.stats(db, id), favourites: await repo.favourites(db, id) }; }
export function search(db: Uow, term: string) { const s = (perm: any, col: string | null) => (!can(db.ctx, perm) ? false : col ? db.inStores(col, perm) : null) as string | null | false; return repo.search(db, term, { customers: s('customers.read', null), products: s('catalog.read', null), sales: s('sales.read', 'x.StoreId'), orders: s('orders.read', 'x.StoreId'), suppliers: s('suppliers.read', null), purchases: s('purchases.read', 'x.StoreId'), complaints: s('complaints.manage', 'x.StoreId') }); }

every('crm.reminders', 5, (ctx) => withTenant(ctx, async (db) => {
  for (const f of await repo.dueReminders(db)) await notify(db, [f.ownerId], { type: 'FOLLOW_UP', title: `Follow-up due: ${f.title}`, link: `/follow-ups/${f.id}`, key: `followup:due:${f.id}:${new Date(f.dueAt).getTime()}` });
  for (const c of await repo.breaches(db)) { const n = { type: 'COMPLAINT' as const, title: `Complaint ${c.number} is past its deadline`, body: c.subject, link: `/complaints/${c.id}`, key: `complaint:breach:${c.id}` }; await notify(db, [c.assigneeId], n); await notifyHolders(db, 'complaints.manage', c.storeId, n); }
}));
every('crm.groups', 60, (ctx) => withTenant(ctx, refreshGroups));
