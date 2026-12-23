import { D, localHour, type CountryPack } from '@rf/shared';
import { env } from '../../config/env';
import { every, on } from '../../jobs/registry';
import { systemCtx, type Ctx } from '../../shared/context';
import { hmacHex, safeEqual } from '../../shared/crypto';
import { notFound } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import * as countries from '../countries/countries.repo';
import { normalizePhone, setConsent } from '../customers/customers.service';
import * as integrations from '../integrations/integrations.repo';
import { configOf } from '../integrations/integrations.service';
import { OutboundError } from '../integrations/outbound';
import { messageProviders, type MessageProvider } from '../integrations/providers';
import { notifyHolders } from '../notifications/notifications.service';
import { getSettings } from '../settings/settings.service';
import * as loyalty from './loyalty.repo';
import * as repo from './marketing.repo';

export const VARIABLES: Record<string, string> = { name: 'Customer’s name', first_name: 'First name', shop: 'Business name', store: 'Customer’s usual store', points: 'Loyalty points', tier: 'Loyalty tier', coupon: 'Coupon code of the campaign' };
export const variablesIn = (body: string) => [...body.matchAll(/\{\{\s*([\w ]*?)\s*\}\}/g)].map((m) => m[1]);
const fill = (text: string, v: Record<string, string>) => text.replace(/\{\{\s*([\w ]*?)\s*\}\}/g, (_, k) => v[k] ?? '');

// Unsubscribe links carry their own signature, so nobody can unsubscribe other people by counting ids.
const sign = (id: string) => hmacHex(env.ENCRYPTION_KEY, `unsubscribe:${id}`).slice(0, 32);
export const unsubscribeToken = (tenantId: number, messageId: number) => { const id = `${tenantId}.${messageId}`; return `${id}.${sign(id)}`; };
export async function unsubscribe(token: string, confirm: boolean) {
  const [t, m, s] = token.split('.'); if (!/^\d{1,15}$/.test(t ?? '') || !/^\d{1,15}$/.test(m ?? '') || !safeEqual(sign(`${t}.${m}`), s ?? '')) throw notFound('Link');
  return withTenant(systemCtx(Number(t), `unsub-${m}`), async (db) => {
    const x = await db.get('Messages', Number(m), 'Link'); if (confirm) await setConsent(db, x.customerId, x.channel, false, 'UNSUBSCRIBE_LINK');
    return { shop: await repo.tenantName(db), channel: x.channel, address: x.channel === 'EMAIL' ? String(x.address ?? '').replace(/^(.).*(@.*)$/, '$1•••$2') : `•••${String(x.address ?? '').slice(-3)}`, unsubscribed: confirm };
  });
}
/** Numbers are stored as typed at the till. Providers need the full international form. */
async function international(db: Uow, c: Row): Promise<string | null> {
  if (!c.phone || !c.phoneNorm) return null; const typed = c.phone.trim(); if (/^(\+|00)/.test(typed)) return `+${typed.replace(/\D/g, '').replace(/^00/, '')}`;
  const store = c.homeStoreId ? await countries.store(db, c.homeStoreId) : null, all = await countries.phonePrefixes(db);
  // Without a home store the address decides. Otherwise the country is only certain when the business trades in one.
  const code = store ? ((await countries.entity(db, store.legalEntityId))!.pack as CountryPack).phonePrefix : c.addressPrefix ?? (all.length === 1 ? all[0] : null);
  return code ? `${code}${c.phoneNorm}` : null;
}
interface Claimed { id: number; provider: MessageProvider; cfg: Row; out: Parameters<MessageProvider['send']>[0] }
const stop = (db: Uow, id: number, Reason: string, Status = 'SUPPRESSED') => db.update('Messages', id, { Status, Reason }).then(() => null);
/** Final checks and the claim happen in one transaction, moments before sending. This is where an opt-out always wins. */
async function claim(db: Uow, m: Row, campaign: Row | null): Promise<Claimed | null> {
  const c = await repo.recipient(db, m.customerId, m.channel), marketing = m.purpose === 'MARKETING', s = (await getSettings(db)).marketing;
  if (!c || c.status !== 'ACTIVE') return stop(db, m.id, 'Customer is not active'); if (marketing && !c.ok) return stop(db, m.id, 'No permission to contact'); if (marketing && c.recent >= s.maxPerCustomerPerDay) return stop(db, m.id, 'Daily message limit reached');
  const to = m.channel === 'EMAIL' ? c.email : await international(db, c); if (!to) return stop(db, m.id, m.channel !== 'EMAIL' && c.phoneNorm ? 'Country of the number is not known' : 'No address');
  const cfg = await integrations.active(db, m.channel), provider = messageProviders.find((p) => p.code === cfg?.provider); if (!cfg || !provider) return stop(db, m.id, 'No provider is connected', 'FAILED');
  const v = (await repo.version(db, m.templateId, m.templateVersion))!, card = (await loyalty.accountsOf(db, c.id))[0], store = c.homeStoreId ? await countries.store(db, c.homeStoreId) : null;
  const values: Record<string, string> = { name: c.name, first_name: c.name.split(/\s+/)[0], shop: await repo.tenantName(db), store: store?.name ?? '', points: String(Math.max(0, card?.points ?? 0)), tier: card?.tierName ?? '', coupon: campaign?.couponId ? (await db.get('Coupons', campaign.couponId)).code : '' };
  const token = unsubscribeToken(db.ctx.tenantId, m.id); let body = fill(v.body, values);
  if (marketing && m.channel === 'EMAIL') body += `\n\n--\nUnsubscribe: ${env.PUBLIC_URL}/unsubscribe/${token}`; if (marketing && m.channel === 'SMS' && s.unsubscribeFooter) body += `\n${s.unsubscribeFooter}`;
  const subject = v.subject ? fill(v.subject, values).replace(/[\r\n]+/g, ' ') : null;
  await db.update('Messages', m.id, { Status: 'SENDING', ClaimedAt: new Date(), Address: to, Subject: subject, Body: body, Provider: provider.code, Cost: campaign?.costPerMessage ?? 0 });
  return { id: m.id, provider, cfg, out: { to, subject, body, providerTemplate: v.providerTemplate, language: v.language, variables: variablesIn(v.body).map((k) => values[k] ?? ''), unsubscribeUrl: marketing ? `${env.PUBLIC_URL}/api/v1/public/unsubscribe/${token}` : null, idempotencyKey: `${db.ctx.tenantId}:${m.id}` } };
}
type Result = 'sent' | 'failed' | 'busy';
async function transmit(ctx: Ctx, x: Claimed): Promise<Result> {
  try {
    const r = await x.provider.send(x.out, configOf(x.cfg)), now = new Date();
    await withTenant(ctx, async (db) => { await db.update('Messages', x.id, { Status: r.status ?? 'SENT', ProviderRef: r.ref, SentAt: now, DeliveredAt: r.status === 'DELIVERED' ? now : undefined }); await integrations.outcome(db, x.cfg.id, null); }); return 'sent';
  } catch (e: any) {
    if (!(e instanceof OutboundError)) throw e;
    // Only "too many requests" proves nothing was sent. Any other failure is not repeated, because the customer may already have the message.
    const busy = e.status === 429; await withTenant(ctx, async (db) => { await db.update('Messages', x.id, busy ? { Status: 'QUEUED', ClaimedAt: null, Cost: 0 } : { Status: 'FAILED', Reason: e.message.slice(0, 300), Cost: 0 }); await integrations.outcome(db, x.cfg.id, e.message); }); return busy ? 'busy' : 'failed';
  }
}
export function quietUntil(at: Date, timezone: string, from: number | null, until: number): Date | null {
  if (from === null || from === until) return null; const quiet = (d: Date) => { const h = localHour(d, timezone); return from < until ? h >= from && h < until : h >= from || h < until; }; if (!quiet(at)) return null;
  const d = new Date(Math.ceil(at.getTime() / 900e3) * 900e3); while (quiet(d)) d.setTime(d.getTime() + 900e3); return d; // quarter hours, because some countries are 45 minutes off
}
const BATCH = 50, GIVE_UP = 10;
export async function sendBatch(ctx: Ctx, campaignId: number) {
  let failures = 0;
  for (let n = 0; ; n++) {
    const step = await withTenant(ctx, async (db): Promise<{ next: Claimed | null; more: boolean }> => {
      const c = await repo.lockCampaign(db, campaignId); if (!c || c.status !== 'SENDING') return { next: null, more: false };
      const p = await repo.progress(db, campaignId), later = async (at: Date) => { await db.emit('campaign.batch', { campaignId }, at); return { next: null, more: false }; };
      if (!p.queued) { if (!p.sending) { await db.transition('Campaigns', campaignId, ['SENDING'], 'SENT', { FinishedAt: new Date() }); await db.emit('campaign.sent', { campaignId }); } return { next: null, more: false }; }
      if (failures >= GIVE_UP) return halt(db, c, `${GIVE_UP} messages in a row failed`); if (c.budget && D(p.spent).plus(c.costPerMessage).gt(c.budget)) return halt(db, c, 'The budget is used up');
      const s = (await getSettings(db)).marketing, quiet = quietUntil(new Date(), c.timezone, s.quietFrom, s.quietUntil); if (quiet) return later(quiet);
      if (n >= BATCH) return later(new Date()); if (p.lastMinute >= c.ratePerMinute) return later(new Date(Date.now() + 60e3));
      const m = await repo.nextQueued(db, campaignId); return m ? { next: await claim(db, m, c), more: true } : { next: null, more: false };
    });
    if (!step.more) return; if (!step.next) continue; const r = await transmit(ctx, step.next); failures = r === 'failed' ? failures + 1 : 0;
    if (r === 'busy') return void await withTenant(ctx, (db) => db.emit('campaign.batch', { campaignId }, new Date(Date.now() + 60e3)));
  }
}
async function halt(db: Uow, c: Row, why: string) { await db.transition('Campaigns', c.id, ['SENDING'], 'PAUSED', {}, why); await notifyHolders(db, 'campaigns.write', null, { type: 'SYSTEM', title: `Campaign “${c.name}” was paused`, body: why, link: `/marketing/campaigns/${c.id}`, key: `campaign:halt:${c.id}:${Date.now()}` }); return { next: null, more: false }; }
export async function sendOne(ctx: Ctx, id: number) { const x = await withTenant(ctx, async (db) => { const m = await repo.lockQueued(db, id); return m ? claim(db, m, null) : null; }); if (x && await transmit(ctx, x) === 'busy') throw new Error('The provider is busy'); }

// Reports and replies from providers ----------------------------------------------------------------------------------
export const applyStatus = (db: Uow, provider: string, s: { ref: string; status: string; error?: string }) => repo.deliver(db, provider, s.ref, s.status, s.error ?? null);
const STOP = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|opt[- ]?out|বন্ধ|स्टप|बन्द|रोक)\s*[.!]*\s*$/i;
/** "STOP" from a number withdraws permission for every customer who uses that number. */
export async function applyInbound(db: Uow, channel: string, m: { from: string; text: string }): Promise<number> {
  if (!STOP.test(m.text)) return 0; const digits = m.from.replace(/\D/g, ''); if (!digits) return 0;
  const phones = new Set([digits, digits.replace(/^0+/, '')]); for (const p of await countries.phonePrefixes(db)) phones.add(normalizePhone(`+${digits}`, p) ?? digits);
  const found = await repo.byPhones(db, [...phones]); for (const c of found) await setConsent(db, c.id, channel, false, 'REPLY_STOP'); return found.length;
}

on('campaign.batch', (ctx, p) => sendBatch(ctx, p.campaignId));
on('message.send', (ctx, p) => sendOne(ctx, p.messageId));
on('sale.completed', async (ctx, p) => { if (p.customerId) await withTenant(ctx, async (db) => repo.attribute(db, p.saleId, (await getSettings(db)).marketing.attributionDays)); });
every('messages.tidy', 5, (ctx) => withTenant(ctx, async (db) => { await repo.stuck(db); for (const c of await repo.running(db)) await db.emit('campaign.batch', { campaignId: c.id }); }));
