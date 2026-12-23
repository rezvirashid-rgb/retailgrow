import { D, type CountryPack } from '@rf/shared';
import { env } from '../../config/env';
import { every, on } from '../../jobs/registry';
import { platformCtx } from '../../middleware/auth';
import { requirePerm, systemCtx, type Ctx } from '../../shared/context';
import { decrypt, encrypt, randomToken } from '../../shared/crypto';
import { badRequest, notFound, rule, unauthenticated } from '../../shared/errors';
import { withPlatform, withTenant, type Row, type Uow } from '../../shared/uow';
import { storeContext } from '../countries/countries.service';
import { applyInbound, applyStatus } from '../marketing/delivery.service';
import { notifyHolders } from '../notifications/notifications.service';
import { pay } from '../sales/orders.service';
import { getSettings } from '../settings/settings.service';
import * as repo from './integrations.repo';
import { checkUrl, OutboundError } from './outbound';
import { allProviders, providerOf, type Config, type Hook, type PaymentProvider } from './providers';

const aad = (tenantId: number, provider: string) => `integration:${tenantId}:${provider}`, secretsOf = (r: Row): Record<string, string> => (r.secretsEnc ? JSON.parse(decrypt(r.secretsEnc, aad(r.tenantId, r.provider))) : {});
export const configOf = (r: Row): Config => ({ settings: r.settings ?? {}, secrets: secretsOf(r), mode: r.mode, hookUrl: `${env.PUBLIC_URL}/api/v1/hooks/${String(r.publicId).toLowerCase()}` });
/** Secrets can be replaced but never read back. */
const view = ({ secretsEnc, tenantId, ...r }: Row) => { const p = providerOf(r.provider); return { ...r, providerName: p?.name, note: p?.note, savedSecrets: Object.keys(secretsEnc ? secretsOf({ secretsEnc, tenantId, ...r }) : {}), webhookUrl: p?.verify ? configOf({ secretsEnc: null, tenantId, ...r }).hookUrl : null }; };
export const list = async (db: Uow) => ({ connected: (await repo.list(db)).map(view), available: allProviders.map((p) => ({ code: p.code, name: p.name, kind: p.kind, note: p.note ?? null, fields: p.fields, webhook: !!p.verify, refunds: p.kind === 'PAYMENT' ? !!p.refund : undefined, currencies: p.kind === 'PAYMENT' ? p.currencies : undefined })) });
export interface IntegrationInput { provider: string; name?: string | null; mode: 'TEST' | 'LIVE'; status: 'ACTIVE' | 'DISABLED'; settings: Record<string, string>; secrets: Record<string, string>; rowVer?: string | null }
export async function save(db: Uow, i: IntegrationInput) {
  const p = providerOf(i.provider); if (!p) throw badRequest('Unknown provider'); const cur = (await repo.list(db)).find((x) => x.provider === i.provider), settings: Record<string, string> = {}, secrets = cur ? secretsOf(cur) : {};
  for (const f of p.fields) { const v = (f.secret ? i.secrets : i.settings)[f.key]?.trim(); if (f.secret) { if (v) secrets[f.key] = v; } else if (v) settings[f.key] = v; if (!f.optional && !(f.secret ? secrets : settings)[f.key]) throw badRequest('Please check the highlighted fields', [{ field: `${f.secret ? 'secrets' : 'settings'}.${f.key}`, message: `${f.label} is required` }]); }
  if (p.code === 'SIMULATOR_PAY' && i.mode === 'LIVE') throw rule('TEST_ONLY', 'The payment simulator works in test mode only');
  if (p.code === 'STRIPE' && /^(sk|rk)_live_/.test(secrets.secretKey) !== (i.mode === 'LIVE')) throw rule('WRONG_KEY', `This is not a ${i.mode.toLowerCase()} key`);
  if (p.code === 'HTTP_SMS') { try { checkUrl(settings.url); } catch (e: any) { throw badRequest(e.message, [{ field: 'settings.url', message: e.message }]); } }
  const row = { Name: i.name || p.name, Mode: i.mode, Status: i.status, SettingsJson: JSON.stringify(settings), SecretsEnc: Object.keys(secrets).length ? encrypt(JSON.stringify(secrets), aad(db.ctx.tenantId, p.code)) : null };
  let id = cur?.id; if (id) await db.update('IntegrationConfigs', id, row, i.rowVer); else id = await db.insert('IntegrationConfigs', { ...row, Provider: p.code, Kind: p.kind });
  await db.audit(cur ? 'UPDATE' : 'CREATE', 'IntegrationConfigs', id!, { before: cur && { mode: cur.mode, status: cur.status, settings: cur.settings }, after: { provider: p.code, mode: i.mode, status: i.status, settings, replacedSecrets: Object.keys(i.secrets).filter((k) => i.secrets[k]).length } }); return view(await db.get('IntegrationConfigs', id!));
}
const outcome = (ctx: Ctx, id: number, e: any = null) => withTenant(ctx, (db) => repo.outcome(db, id, e ? String(e.message ?? e) : null));
export async function test(ctx: Ctx, id: number) {
  const row = await withTenant(ctx, (db) => db.get('IntegrationConfigs', id, 'Integration')), p = providerOf(row.provider)!; if (!p.test) return { ok: true, message: 'This connection cannot be tested without sending something. Send yourself a message to try it.' };
  try { await p.test(configOf(row)); await outcome(ctx, id); return { ok: true, message: 'Connected' }; } catch (e: any) { await outcome(ctx, id, e); return { ok: false, message: e.message }; }
}

// Payment links -------------------------------------------------------------------------------------------------------
const payUrl = (token: string) => `${env.PUBLIC_URL}/pay/${token}`, requestView = (r: Row) => ({ id: r.id, provider: r.provider, tenderCode: r.tenderCode, amount: r.amount, currency: r.currencyCode, status: r.status, url: payUrl(r.token), error: r.error, expiresAt: r.expiresAt, paidAt: r.paidAt, transactionRef: r.transactionRef });
export async function requestPayment(ctx: Ctx, orderId: number, i: { integrationId: number; amount?: string; returnUrl?: string; hours?: number }) {
  const s = await withTenant(ctx, async (db) => {
    const o = await db.get('Orders', orderId, 'Order'); requirePerm(ctx, 'orders.write', o.storeId); if (o.status === 'CANCELLED') throw rule('ORDER_CANCELLED', 'This order was cancelled');
    const cfg = await db.get('IntegrationConfigs', i.integrationId, 'Integration'), p = providerOf(cfg.provider) as PaymentProvider; if (cfg.kind !== 'PAYMENT' || cfg.status !== 'ACTIVE') throw rule('NOT_ACTIVE', 'This payment provider is not switched on'); const c = await storeContext(db, o.storeId), pack: CountryPack = c.pack;
    const tender = pack.tenders.find((t) => (p.tenders.length ? p.tenders.includes(t.code) : t.kind === 'WALLET' || t.kind === 'CARD')); if (!tender || (p.currencies && !p.currencies.includes(o.currencyCode))) throw rule('WRONG_CURRENCY', `${p.name} cannot take ${o.currencyCode} here`);
    const due = D(o.total).minus(o.paidTotal).minus(await repo.openTotal(db, orderId)), amount = i.amount ? D(i.amount) : due; if (due.lte(0)) throw rule('ALREADY_PAID', 'This order is paid, or a payment link for the rest is already open'); if (amount.lte(0) || amount.gt(due) || amount.decimalPlaces() > pack.currency.decimals) throw rule('BAD_AMOUNT', `Enter an amount up to ${due.toFixed(pack.currency.decimals)}`);
    const id = await db.insert('PaymentRequests', { Token: randomToken(24), OrderId: orderId, IntegrationId: cfg.id, TenderCode: tender.code, Provider: p.code, Amount: amount, CurrencyCode: o.currencyCode, ReturnUrl: i.returnUrl ?? null, ExpiresAt: new Date(Date.now() + (i.hours ?? 24) * 3600e3), CreatedBy: ctx.userId }); await db.audit('PAYMENT_LINK', 'Orders', orderId, { after: { amount: amount.toFixed(4), provider: p.code }, storeId: o.storeId });
    return { cfg, p, r: await db.get('PaymentRequests', id), start: await startInput(db, await db.get('PaymentRequests', id), o) };
  });
  try { const x = await s.p.start(s.start, configOf(s.cfg)); await withTenant(ctx, (db) => db.update('PaymentRequests', s.r.id, { ProviderRef: x.ref, CheckoutUrl: x.url })); await outcome(ctx, s.cfg.id); }
  catch (e: any) { await withTenant(ctx, (db) => db.update('PaymentRequests', s.r.id, { Status: 'FAILED', Error: String(e.message).slice(0, 500) })); await outcome(ctx, s.cfg.id, e); if (e instanceof OutboundError) throw rule('PROVIDER_ERROR', `${s.p.name}: ${e.message}`); throw e; }
  return requestView(await withTenant(ctx, (db) => db.get('PaymentRequests', s.r.id)));
}
async function startInput(db: Uow, r: Row, o: Row) { const c = o.customerId ? await db.find('Customers', o.customerId) : null; return { token: r.token, amount: r.amount, currency: r.currencyCode, reference: o.number, description: `Order ${o.number}`, returnUrl: r.returnUrl ?? payUrl(r.token), customer: { name: c?.name ?? null, email: c?.email ?? null, phone: c?.phone ?? null } }; }
export const requests = async (db: Uow, orderId: number) => { const o = await db.get('Orders', orderId, 'Order'); requirePerm(db.ctx, 'orders.read', o.storeId); return (await repo.requestsOf(db, orderId)).map(requestView); };
/** Asks the provider whether the money arrived, then records it once, however many times this runs. */
export async function confirm(ctx: Ctx, requestId: number): Promise<string> {
  const { r, cfg } = await withTenant(ctx, async (db) => { const r = await db.get('PaymentRequests', requestId); return { r, cfg: await db.get('IntegrationConfigs', r.integrationId) }; }); if (r.status === 'PAID' || r.status === 'REVIEW' || !r.providerRef) return r.status;
  const st = await (providerOf(cfg.provider) as PaymentProvider).check({ ref: r.providerRef, token: r.token, amount: r.amount, currency: r.currencyCode }, configOf(cfg));
  return withTenant(ctx, async (db) => {
    const x = (await repo.lockRequest(db, requestId))!; if (x.status === 'PAID' || x.status === 'REVIEW') return x.status;
    if (st.state !== 'PAID') { const next = st.state === 'PENDING' ? (new Date(x.expiresAt) < new Date() ? 'EXPIRED' : 'PENDING') : st.state; if (next !== x.status) await db.update('PaymentRequests', requestId, { Status: next }); return next; }
    const ref = st.transactionRef || x.providerRef, o = await db.get('Orders', x.orderId); let why: string | null = null;
    if (!D(st.amount ?? 0).eq(x.amount) || st.currency !== x.currencyCode) why = `The provider reports ${st.currency} ${st.amount}, not ${x.currencyCode} ${Number(x.amount)}`; else if (o.status === 'CANCELLED') why = 'The order was cancelled before the money arrived'; else if (D(o.total).minus(o.paidTotal).lt(x.amount)) why = 'The order was already paid another way';
    if (why) { await db.update('PaymentRequests', requestId, { Status: 'REVIEW', TransactionRef: ref, Error: why, PaidAt: new Date() }); await notifyHolders(db, 'finance.read', o.storeId, { type: 'ORDER', title: `Money received for ${o.number} needs a decision`, body: `${why}. ${cfg.name} reference ${ref}.`, link: `/orders/${o.id}`, key: `payreq:${requestId}` }); return 'REVIEW'; }
    await pay(db, o.id, { payments: [{ method: x.tenderCode, amount: x.amount, reference: String(ref).slice(0, 120) }] }); await repo.linkPayment(db, o.id, String(ref).slice(0, 120), x.provider, ref);
    await db.update('PaymentRequests', requestId, { Status: 'PAID', TransactionRef: ref, Error: null, PaidAt: new Date() }); await db.emit('payment.received', { orderId: o.id, storeId: o.storeId, amount: x.amount, currency: x.currencyCode }); return 'PAID';
  });
}
const platform = () => platformCtx(null, 'Public', `public-${randomToken(6)}`, null);
/** What the customer sees on the payment page. The unguessable token is their only credential. */
export async function publicPayment(token: string, check: boolean) {
  const t = await withPlatform(platform(), (db) => repo.requestTenant(db, token)); if (!t) throw notFound('Payment link'); const ctx = systemCtx(t.tenantId, `pay-${t.id}`);
  if (check) await confirm(ctx, t.id).catch((e) => { if (!(e instanceof OutboundError)) throw e; });
  return withTenant(ctx, async (db) => { const r = await db.get('PaymentRequests', t.id), o = await db.get('Orders', r.orderId), c = await storeContext(db, o.storeId), open = r.status === 'PENDING' && new Date(r.expiresAt) > new Date() && o.status !== 'CANCELLED';
    let form = null; if (open && !r.checkoutUrl) { const cfg = await db.get('IntegrationConfigs', r.integrationId); form = (await (providerOf(r.provider) as PaymentProvider).start(await startInput(db, r, o), configOf(cfg))).form ?? null; }
    return { shop: c.entity.name, store: c.store.name, order: o.number, amount: r.amount, currency: r.currencyCode, symbol: c.pack.currency.symbol, provider: providerOf(r.provider)?.name, status: r.status === 'REVIEW' ? 'PAID' : !open && r.status === 'PENDING' ? 'EXPIRED' : r.status, url: open ? r.checkoutUrl : null, form }; });
}

// Refunds through the gateway -----------------------------------------------------------------------------------------
async function queueRefunds(ctx: Ctx, by: 'ReturnId' | 'OrderId', id: number) { await withTenant(ctx, async (db) => { for (const r of await repo.gatewayRefunds(db, by, id)) await db.emit('refund.send', { refundId: r.id }); }); }
export async function sendRefund(ctx: Ctx, refundId: number) {
  const x = await withTenant(ctx, async (db) => { const f = await repo.refund(db, refundId); if (!f || f.status !== 'PENDING') return null; const cfg = (await repo.list(db)).find((c) => c.provider === f.provider); return { f, cfg }; }); if (!x) return;
  const p = x.cfg && (providerOf(x.cfg.provider) as PaymentProvider), tell = (error: string, status: string) => withTenant(ctx, async (db) => { if ((await repo.refund(db, refundId))?.status !== 'PENDING') return; await repo.finishRefund(db, refundId, { Status: status, Error: error.slice(0, 500) }); await notifyHolders(db, 'finance.read', x.f.storeId, { type: 'CASH', title: `A refund of ${x.f.currencyCode} ${Number(x.f.amount)} has not reached the customer`, body: error, link: '/refunds', key: `refund:${refundId}` }); });
  if (!p?.refund || x.cfg!.status !== 'ACTIVE') return tell(`${p?.name ?? x.f.provider} cannot refund automatically. Refund it in their dashboard, then mark it as sent.`, 'FAILED');
  try { const r = await p.refund({ transactionRef: x.f.providerRef, amount: x.f.amount, currency: x.f.currencyCode, idempotencyKey: `refund-${ctx.tenantId}-${refundId}` }, configOf(x.cfg!)); await withTenant(ctx, (db) => repo.finishRefund(db, refundId, { Status: 'COMPLETED', Reference: r.ref, Error: null })); await outcome(ctx, x.cfg!.id); }
  // The same idempotency key makes a repeat safe, but providers forget keys after a day, so a person takes over then.
  catch (e: any) { await outcome(ctx, x.cfg!.id, e); if (e instanceof OutboundError && e.retry && Date.now() - new Date(x.f.at).getTime() < 20 * 3600e3) return void await withTenant(ctx, (db) => repo.finishRefund(db, refundId, { Error: e.message.slice(0, 500) })); return tell(`${p.name}: ${e.message}`, 'FAILED'); }
}
export async function settleRefund(db: Uow, id: number, reference: string) { const f = await repo.refund(db, id); if (!f) throw notFound('Refund'); requirePerm(db.ctx, 'finance.post', f.storeId); if (f.status === 'COMPLETED') throw rule('ALREADY_DONE', 'This refund is already complete'); await repo.finishRefund(db, id, { Status: 'COMPLETED', Reference: reference, Error: null }); await db.audit('SETTLE', 'Refunds', id, { after: { reference }, storeId: f.storeId }); }

// Webhooks ------------------------------------------------------------------------------------------------------------
async function endpoint(publicId: string) {
  const row = /^[0-9a-f-]{36}$/i.test(publicId) ? await withPlatform(platform(), (db) => repo.byPublicId(db, publicId)) : undefined, p = row && providerOf(row.provider); if (!row || !p?.verify || row.status !== 'ACTIVE' || row.tenantStatus !== 'ACTIVE') throw notFound('Webhook');
  return { row, p, cfg: configOf(row), ctx: systemCtx(row.tenantId, `hook-${row.id}`) };
}
/** Checks the signature, stores the event once and answers quickly. The work happens in the background. */
export async function receive(publicId: string, h: Hook) {
  const e = await endpoint(publicId); if (!e.p.verify!(h, e.cfg)) throw unauthenticated('Bad signature');
  await withTenant(e.ctx, async (db) => { for (const x of e.p.parse!(h)) { const id = await repo.record(db, { integrationId: e.row.id, key: x.key.slice(0, 200), type: x.type.slice(0, 80), payload: h.body.toString('utf8') }); if (id) await db.emit('webhook.received', { eventId: id }); } });
}
export async function handshake(publicId: string, q: Record<string, any>) { const e = await endpoint(publicId); const token = e.cfg.secrets.verifyToken; if (!token || q['hub.mode'] !== 'subscribe' || q['hub.verify_token'] !== token) throw unauthenticated('Bad token'); return String(q['hub.challenge'] ?? '').replace(/[^\w-]/g, '').slice(0, 200); }
export async function processEvent(ctx: Ctx, eventId: number) {
  const pays: string[] = [], got = await withTenant(ctx, async (db) => {
    const e = await repo.lockEvent(db, eventId); if (!e || e.status === 'PROCESSED' || e.status === 'IGNORED') return null; const cfg = await db.get('IntegrationConfigs', e.integrationId);
    const x = providerOf(cfg.provider)!.parse!({ headers: {}, query: {}, body: Buffer.from(e.payload) }).find((v) => v.key.slice(0, 200) === e.eventKey); let used = 0;
    for (const s of x?.statuses ?? []) used += await applyStatus(db, cfg.provider, s); for (const m of x?.inbound ?? []) used += await applyInbound(db, cfg.kind, m); if (x?.payment) pays.push(x.payment.ref);
    // A delivery report can overtake our own record of the message, so give it a few tries before setting it aside.
    if (!pays.length) { const early = !used && !!x?.statuses?.length && e.attempts < 3 && Date.now() - new Date(e.receivedAt).getTime() < 600e3; await repo.finishEvent(db, eventId, used ? 'PROCESSED' : early ? 'FAILED' : 'IGNORED', used ? null : 'Nothing here matches this event'); if (early) return { retry: true, cfg }; } return { retry: false, cfg };
  }); if (!got) return; if (got.retry) throw new Error('Event arrived before its message was recorded');
  if (pays.length) try { let known = false; for (const ref of pays) { const r = await withTenant(ctx, (db) => repo.requestByRef(db, got.cfg.id, ref)); if (r) { known = true; await confirm(ctx, r.id); } } await withTenant(ctx, (db) => repo.finishEvent(db, eventId, known ? 'PROCESSED' : 'IGNORED', known ? null : 'No payment link matches this event')); } catch (e: any) { await withTenant(ctx, (db) => repo.finishEvent(db, eventId, 'FAILED', String(e.message))); throw e; }
}
export async function replay(db: Uow, id: number) { const e = await db.get('WebhookEvents', id, 'Event'); await db.update('WebhookEvents', id, { Status: 'RECEIVED', Error: null }); await db.emit('webhook.received', { eventId: id }); await db.audit('REPLAY', 'WebhookEvents', id, { before: { status: e.status } }); }

on('webhook.received', (ctx, p) => processEvent(ctx, p.eventId));
on('return.completed', (ctx, p) => queueRefunds(ctx, 'ReturnId', p.returnId));
on('order.status', async (ctx, p) => { if (p.status === 'CANCELLED') await queueRefunds(ctx, 'OrderId', p.orderId); });
on('refund.send', (ctx, p) => sendRefund(ctx, p.refundId));
// Webhooks can be lost, so open payments and refunds are also checked regularly.
every('payments.reconcile', 10, async (ctx) => { const { a, b } = await withTenant(ctx, async (db) => ({ a: await repo.toCheck(db), b: await repo.pendingRefunds(db) })); for (const r of a) await confirm(ctx, r.id).catch((e) => { if (!(e instanceof OutboundError)) throw e; }); for (const r of b) await sendRefund(ctx, r.id); });
every('webhooks.purge', 24 * 60, (ctx) => withTenant(ctx, async (db) => repo.purgeEvents(db, (await getSettings(db)).retention.webhookDays)));
