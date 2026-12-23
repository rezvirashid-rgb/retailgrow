import { D } from '@rf/shared';
import { every, on } from '../../jobs/registry';
import { can } from '../../shared/context';
import { badRequest, forbidden, rule } from '../../shared/errors';
import { withTenant, type Uow } from '../../shared/uow';
import { refreshGroup } from '../crm/crm.service';
import { assertNotSelf } from '../inventory/inventory.service';
import * as integrations from '../integrations/integrations.repo';
import { notifyHolders } from '../notifications/notifications.service';
import { history } from '../sales/sales.repo';
import { getSettings } from '../settings/settings.service';
import { VARIABLES, variablesIn } from './delivery.service';
import * as repo from './marketing.repo';

export interface TemplateInput { name: string; channel?: 'EMAIL' | 'SMS' | 'WHATSAPP'; purpose?: 'MARKETING' | 'TRANSACTIONAL'; subject?: string | null; body: string; providerTemplate?: string | null; language?: string; status?: 'ACTIVE' | 'ARCHIVED'; rowVer?: string | null }
export async function saveTemplate(db: Uow, id: number | null, i: TemplateInput) {
  const cur = id ? await db.get('MessageTemplates', id, 'Template') : null, channel = cur?.channel ?? i.channel, purpose = cur?.purpose ?? i.purpose ?? 'MARKETING'; if (!channel) throw badRequest('Choose a channel');
  // Transactional messages skip the permission check, so an ordinary marketer must not be able to relabel an advert as one.
  if (purpose === 'TRANSACTIONAL' && !can(db.ctx, 'campaigns.approve')) throw forbidden('Only someone who approves campaigns can write service messages');
  const unknown = variablesIn(`${i.subject ?? ''} ${i.body}`).filter((v) => !(v in VARIABLES)); if (unknown.length) throw badRequest('Please check the highlighted fields', [{ field: 'body', message: `{{${unknown[0]}}} is not available. Use ${Object.keys(VARIABLES).map((v) => `{{${v}}}`).join(', ')}` }]);
  if (channel === 'EMAIL' && !i.subject) throw badRequest('Please check the highlighted fields', [{ field: 'subject', message: 'An email needs a subject' }]); if (channel === 'WHATSAPP' && !i.providerTemplate) throw badRequest('Please check the highlighted fields', [{ field: 'providerTemplate', message: 'Enter the name of the template Meta approved' }]);
  const text = { Subject: channel === 'EMAIL' ? i.subject : null, Body: i.body, ProviderTemplate: i.providerTemplate ?? null, Language: i.language ?? 'en' };
  if (!id) { id = await db.insert('MessageTemplates', { Name: i.name, Channel: channel, Purpose: purpose }); await db.insert('MessageTemplateVersions', { TemplateId: id, Version: 1, ...text, CreatedBy: db.ctx.userId }); }
  else { const v = (await repo.version(db, id, cur!.currentVersion))!, same = v.subject === text.Subject && v.body === text.Body && v.providerTemplate === text.ProviderTemplate && v.language === text.Language, next = cur!.currentVersion + (same ? 0 : 1); await db.update('MessageTemplates', id, { Name: i.name, CurrentVersion: next, Status: i.status }, i.rowVer); if (!same) await db.insert('MessageTemplateVersions', { TemplateId: id, Version: next, ...text, CreatedBy: db.ctx.userId }); }
  await db.audit(cur ? 'UPDATE' : 'CREATE', 'MessageTemplates', id, { before: cur, after: i }); return { id };
}
export interface CampaignInput { name: string; templateId: number; groupId?: number | null; couponId?: number | null; timezone: string; currency: string; scheduledAt?: string | null; budget?: string | null; costPerMessage?: string; ratePerMinute?: number; rowVer?: string | null }
export async function saveCampaign(db: Uow, id: number | null, i: CampaignInput) {
  const t = await db.get('MessageTemplates', i.templateId, 'Template'); if (t.status !== 'ACTIVE' || t.purpose !== 'MARKETING') throw rule('WRONG_TEMPLATE', 'Choose an active marketing template'); if (i.groupId && (await db.get('CustomerGroups', i.groupId, 'Group')).status !== 'ACTIVE') throw rule('GROUP_ARCHIVED', 'This group was archived');
  try { new Intl.DateTimeFormat('en', { timeZone: i.timezone }); } catch { throw badRequest('Unknown time zone'); } if (i.couponId) await db.get('Coupons', i.couponId, 'Coupon'); if (variablesIn((await repo.version(db, t.id, t.currentVersion))!.body).includes('coupon') && !i.couponId) throw rule('COUPON_NEEDED', 'This template shows a coupon, so choose one');
  const row = { Name: i.name, Channel: t.channel, TemplateId: t.id, GroupId: i.groupId ?? null, CouponId: i.couponId ?? null, Timezone: i.timezone, CurrencyCode: i.currency, ScheduledAt: i.scheduledAt ? new Date(i.scheduledAt) : null, Budget: i.budget ?? null, CostPerMessage: i.costPerMessage ?? '0', RatePerMinute: i.ratePerMinute ?? 300 };
  if (id) { const c = await db.get('Campaigns', id, 'Campaign'); if (c.status !== 'DRAFT') throw rule('LOCKED', 'Only a draft can be changed'); await db.update('Campaigns', id, row, i.rowVer); await db.audit('UPDATE', 'Campaigns', id, { before: c, after: i }); } else { id = await db.insert('Campaigns', { ...row, CreatedBy: db.ctx.userId }); await db.history('Campaigns', id, null, 'DRAFT'); await db.audit('CREATE', 'Campaigns', id, { after: i }); }
  return { id };
}
export async function preview(db: Uow, i: { groupId?: number | null; channel: string; costPerMessage?: string }) { if (i.groupId) await refreshGroup(db, i.groupId); const a = (await repo.audience(db, i.groupId ?? null, i.channel)) as { total: number; eligible: number; noConsent: number; noAddress: number }; return { ...a, cost: D(i.costPerMessage ?? 0).times(a.eligible).toFixed(4), provider: (await integrations.active(db, i.channel))?.name ?? null }; }
export async function act(db: Uow, id: number, action: 'submit' | 'approve' | 'reject' | 'pause' | 'resume' | 'cancel', note?: string | null) {
  const c = await db.get('Campaigns', id, 'Campaign'), approver = can(db.ctx, 'campaigns.approve'); if (['approve', 'reject', 'resume'].includes(action) && !approver) throw forbidden('Someone with approval rights must do this');
  if (action === 'submit') {
    const t = await db.get('MessageTemplates', c.templateId), a = await preview(db, { groupId: c.groupId, channel: c.channel, costPerMessage: c.costPerMessage }); if (!a.provider) throw rule('NO_PROVIDER', `Connect a provider for ${c.channel.toLowerCase()} messages first`); if (!a.eligible) throw rule('NOBODY', 'Nobody in this audience has given permission and an address');
    await db.transition('Campaigns', id, ['DRAFT'], 'PENDING', { TemplateVersion: t.currentVersion }, note); await notifyHolders(db, 'campaigns.approve', null, { type: 'APPROVAL', title: `Campaign “${c.name}” needs approval`, body: `${a.eligible} customers would receive it`, link: `/marketing/campaigns/${id}`, key: `campaign:pending:${id}:${Date.now()}` }, db.ctx.userId);
  } else if (action === 'approve') {
    await assertNotSelf(db, c.createdBy, 'campaigns.approve', db.ctx.storeId ?? 0, 'Someone else must approve a campaign you created'); if (c.couponId && (await db.get('Coupons', c.couponId)).status !== 'APPROVED') throw rule('COUPON_NOT_READY', 'Approve the coupon first');
    const at = c.scheduledAt && new Date(c.scheduledAt) > new Date() ? new Date(c.scheduledAt) : new Date(); await db.transition('Campaigns', id, ['PENDING'], 'SCHEDULED', { ApprovedBy: db.ctx.userId, ScheduledAt: at }, note); await db.emit('campaign.start', { campaignId: id }, at);
  } else if (action === 'reject') await db.transition('Campaigns', id, ['PENDING'], 'DRAFT', { TemplateVersion: null }, note);
  else if (action === 'pause') await db.transition('Campaigns', id, ['SENDING', 'SCHEDULED'], 'PAUSED', {}, note);
  else if (action === 'resume') { const to = c.startedAt ? 'SENDING' : 'SCHEDULED'; await db.transition('Campaigns', id, ['PAUSED'], to, {}, note); await db.emit(c.startedAt ? 'campaign.batch' : 'campaign.start', { campaignId: id }, !c.startedAt && new Date(c.scheduledAt) > new Date() ? new Date(c.scheduledAt) : undefined); }
  else { await db.transition('Campaigns', id, ['DRAFT', 'PENDING', 'SCHEDULED', 'SENDING', 'PAUSED'], 'CANCELLED', { FinishedAt: new Date() }, note); await repo.dropQueued(db, id, 'The campaign was cancelled'); }
  await db.audit(action.toUpperCase(), 'Campaigns', id, { after: { note } }); return { status: (await db.get('Campaigns', id)).status };
}
export async function start(db: Uow, id: number) {
  const c = await repo.lockCampaign(db, id); if (!c || c.status !== 'SCHEDULED' || new Date(c.scheduledAt) > new Date(Date.now() + 1000)) return;
  if (c.groupId) await refreshGroup(db, c.groupId); await db.transition('Campaigns', id, ['SCHEDULED'], 'SENDING', { StartedAt: new Date() }); await repo.enqueue(db, c); await db.emit('campaign.batch', { campaignId: id });
}
export async function detail(db: Uow, id: number) {
  const c = await db.get('Campaigns', id, 'Campaign'), t = await db.get('MessageTemplates', c.templateId), counts = await repo.counts(db, id);
  return { ...c, templateName: t.name, content: await repo.version(db, t.id, c.templateVersion ?? t.currentVersion), groupName: c.groupId ? (await db.get('CustomerGroups', c.groupId)).name : null, coupon: c.couponId ? (await db.get('Coupons', c.couponId)).code : null, audience: ['DRAFT', 'PENDING', 'SCHEDULED'].includes(c.status) ? await repo.audience(db, c.groupId, c.channel) : null, results: counts, reasons: await repo.reasons(db, id), revenue: await repo.revenue(db, id), attributionDays: (await getSettings(db)).marketing.attributionDays, history: await history(db, 'Campaigns', id) };
}
/** One message to one customer, written by a member of staff from a template. */
export async function messageCustomer(db: Uow, customerId: number, templateId: number) {
  await db.get('Customers', customerId, 'Customer'); const t = await db.get('MessageTemplates', templateId, 'Template'); if (t.status !== 'ACTIVE') throw rule('WRONG_TEMPLATE', 'This template was archived'); if (variablesIn((await repo.version(db, t.id, t.currentVersion))!.body).includes('coupon')) throw rule('WRONG_TEMPLATE', 'This template needs a campaign, because it shows a coupon');
  const id = await db.insert('Messages', { CustomerId: customerId, Channel: t.channel, Purpose: t.purpose, TemplateId: t.id, TemplateVersion: t.currentVersion, CreatedBy: db.ctx.userId }); await db.emit('message.send', { messageId: id }); await db.audit('MESSAGE', 'Customers', customerId, { after: { template: t.name } }); return { id };
}
on('campaign.start', (ctx, p) => withTenant(ctx, (db) => start(db, p.campaignId)));
every('campaigns.start', 5, (ctx) => withTenant(ctx, async (db) => { for (const c of await repo.due(db)) await start(db, c.id); }));
