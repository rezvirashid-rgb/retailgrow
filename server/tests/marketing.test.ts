import { createHmac } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import '../src/jobs';
import { drain, runSchedule } from '../src/jobs/registry';
import { isPublicAddress, outbound } from '../src/modules/integrations/outbound';
import { quietUntil, unsubscribeToken } from '../src/modules/marketing/delivery.service';
import { account, base, call, healthy, key, product, shop, type Shop } from './kit';

const idem = () => ({ 'idempotency-key': key() });
const open = (s: Shop) => s.api.post('/shifts', { terminalId: s.terminalId, openingCash: '1000' });
const sell = (s: Shop, variantId: number, quantity: number, customerId: number | null, payments: any[]) => s.api.post('/sales/checkout', { terminalId: s.terminalId, customerId, items: [{ variantId, quantity }], payments }, idem());
const giveBack = (s: Shop, saleId: number, saleLineId: number, quantity: number, extra = {}) => s.api.post(`/sales/${saleId}/returns`, { terminalId: s.terminalId, reason: 'Changed mind', lines: [{ saleLineId, quantity }], ...extra }, idem());
const program = (s: Shop, o: any = {}) => s.api.put('/loyalty/programs', { legalEntityId: s.entityId, name: 'Rewards', spendPerPoint: '100', pointValue: '1', ...o });
const noQuiet = async (s: Shop, o: any = {}) => { const g = await s.api.get('/settings'); await s.api.put('/settings', { name: g.name, settings: { ...g.settings, marketing: { ...g.settings.marketing, quietFrom: null, ...o } } }); };
/** What we owe customers in points equals the LOYALTY account, exactly. */
async function owed(s: Shop) { const p = (await s.api.get('/loyalty/programs'))[0]; expect(await account(s, 'LOYALTY')).toBeCloseTo(-Number(p.liability), 4); await healthy(s); return p.outstanding as number; }
const points = async (s: Shop, c: number) => (await s.api.get(`/customers/${c}/loyalty`)).accounts[0];

describe('loyalty', () => {
  it.each([['BD', '1150', '100', '1', 10], ['NP', '1130', '100', '1', 10], ['US', '100', '10', '0.1', 10]])('%s: earns on the value before tax, redeems, and reverses with a return', async (country, price, spend, value, perItem) => {
    const s = await shop(country), p = await product(s, { price, cost: '20', stock: '50' }); await open(s); await program(s, { spendPerPoint: spend, pointValue: value });
    const c = (await s.api.post('/customers', { name: 'Asha' })).id, total = async (q: number) => (await s.api.post('/sales/quote', { customerId: c, items: [{ variantId: p.variantId, quantity: q }] })).total;
    const first = await sell(s, p.variantId, 4, c, [{ method: 'CARD', amount: await total(4) }]); expect(first.loyalty).toEqual({ earned: 4 * perItem, redeemed: 0, balance: 4 * perItem }); expect(await owed(s)).toBe(4 * perItem);
    const pay = (30 * Number(value)).toFixed(2), second = await sell(s, p.variantId, 1, c, [{ method: 'POINTS', amount: pay }, { method: 'CARD', amount: (Number(await total(1)) - Number(pay)).toFixed(2) }]);
    expect(second.loyalty.redeemed).toBe(30); expect(second.loyalty.earned).toBe(9); // nothing is earned on the part paid with points
    expect(await owed(s)).toBe(19);
    // Returning the four items one at a time takes back exactly the 40 points they earned; the balance may go below zero.
    const line = (await s.api.get(`/sales/${first.id}`)).lines[0].id; for (let i = 0; i < 4; i++) { await giveBack(s, first.id, line, 1); await owed(s); } expect((await points(s, c)).points).toBe(-21);
    // The points used on the second sale come back as points, and its card money as card money.
    const back = await giveBack(s, second.id, (await s.api.get(`/sales/${second.id}`)).lines[0].id, 1); expect(back.refunds.find((r: any) => r.method === 'POINTS').amount).toBe(Number(pay).toFixed(4));
    expect(await owed(s)).toBe(0); expect(await account(s, 'CARD')).toBe(0); expect((await points(s, c)).usable).toBe(0);
  });
  it('refuses points that do not exist, wrong amounts and cash for points; two tills cannot spend the same points', async () => {
    const s = await shop('BD'), p = await product(s, { price: '1150', stock: '50' }); await open(s); await program(s, { minRedeem: 5, maxRedeemPct: 50 });
    const c = (await s.api.post('/customers', { name: 'Asha' })).id, id = (await s.api.get('/loyalty/programs'))[0].id, buy = (pts: string, card: string, customerId: number | null = c) => s.api.raw('POST', '/sales/checkout', { terminalId: s.terminalId, customerId, items: [{ variantId: p.variantId, quantity: 1 }], payments: [{ method: 'POINTS', amount: pts }, { method: 'CARD', amount: card }] }, idem());
    await s.api.post(`/loyalty/programs/${id}/members`, { customerId: c }); await s.api.post(`/loyalty/programs/${id}/adjust`, { customerId: c, points: 100, note: 'Welcome gift' }, idem());
    expect((await buy('4', '1146')).code).toBe('MIN_REDEEM'); expect((await buy('10.5', '1139.5')).code).toBe('BAD_POINTS'); expect((await buy('600', '550')).code).toBe('MAX_REDEEM'); expect((await buy('101', '1049')).code).toBe('NOT_ENOUGH_POINTS'); expect((await buy('50', '1100', null)).code).toBe('NO_LOYALTY');
    const both = await Promise.all([buy('100', '1050'), buy('100', '1050')]); expect(both.map((r) => r.status).sort()).toEqual([200, 422].map((x) => (x === 200 ? both.find((b) => b.status < 300)!.status : x)).sort()); expect(both.filter((r) => r.status < 300)).toHaveLength(1); await owed(s);
    const sale = both.find((r) => r.status < 300)!.data, line = (await s.api.get(`/sales/${sale.id}`)).lines[0].id;
    expect((await s.api.raw('POST', `/sales/${sale.id}/returns`, { terminalId: s.terminalId, reason: 'x', lines: [{ saleLineId: line, quantity: 1 }], refunds: [{ method: 'CASH', amount: '1150' }] }, idem())).code).toBe('POINTS_FIRST');
    expect((await s.api.raw('POST', `/loyalty/programs/${id}/adjust`, { customerId: c, points: -5000, note: 'x' }, idem())).code).toBe('NOT_ENOUGH_POINTS');
  });
  it('expires old points, moves tiers up with spending, and revalues what is owed when a point changes value', async () => {
    const s = await shop('BD'), p = await product(s, { price: '1150', stock: '50' }); await open(s); const base = { expiryMonths: 12, tiers: [{ name: 'Silver', minSpend: '1000', multiplier: 1 }, { name: 'Gold', minSpend: '3000', multiplier: 2 }] }; await program(s, base);
    const c = (await s.api.post('/customers', { name: 'Asha' })).id, card = (q: number) => [{ method: 'CARD', amount: String(1150 * q) }];
    await sell(s, p.variantId, 1, c, card(1)); await drain(s.tenantId); expect((await points(s, c)).tierName).toBe('Silver'); await sell(s, p.variantId, 2, c, card(2)); await drain(s.tenantId); expect((await points(s, c)).tierName).toBe('Gold');
    expect((await sell(s, p.variantId, 1, c, card(1))).loyalty.earned).toBe(20); expect(await owed(s)).toBe(50);
    await s.db((db) => db.exec(`UPDATE TOP (1) dbo.LoyaltyLots SET ExpiresAt = DATEADD(DAY, -1, SYSUTCDATETIME()) WHERE TenantId = @tid AND Points = 10`)); expect((await points(s, c)).usable).toBe(40);
    await runSchedule('loyalty.daily', s.tenantId); await runSchedule('loyalty.daily', s.tenantId); expect(await owed(s)).toBe(40);
    const cur = (await s.api.get('/loyalty/programs'))[0]; await program(s, { ...base, tiers: cur.tiers.map((t: any) => ({ id: t.id, name: t.name, minSpend: t.minSpend, multiplier: Number(t.multiplier) })), pointValue: '2' }); expect(await owed(s)).toBe(40); expect(await account(s, 'LOYALTY')).toBe(-80);
  });
});

describe('campaigns', () => {
  let s: Shop, ids: Record<string, number>, templateId: number;
  const customer = async (name: string, phone: string, channels = ['SMS']) => (await s.api.post('/customers', { name, phone, email: `${name.toLowerCase()}@example.test`, consents: channels.map((channel) => ({ channel, granted: true })), confirmDuplicate: true })).id as number;
  const make = async (o: any = {}) => (await s.api.post('/campaigns', { name: 'Eid sale', templateId, timezone: 'Asia/Dhaka', currency: 'BDT', costPerMessage: '0.5', ...o })).id as number;
  const go = async (id: number) => { await s.api.post(`/campaigns/${id}/status`, { action: 'submit' }); await s.api.post(`/campaigns/${id}/status`, { action: 'approve' }); };
  const sentTo = async (id: number) => (await s.api.get(`/messages?campaignId=${id}&limit=200`)).filter((m: any) => ['SENT', 'DELIVERED', 'READ'].includes(m.status)).map((m: any) => m.customerId).sort((a: number, b: number) => a - b);
  beforeAll(async () => {
    s = await shop('BD'); await noQuiet(s, { maxPerCustomerPerDay: 20 }); await s.api.put('/integrations', { provider: 'SIMULATOR_SMS' }); templateId = (await s.api.post('/templates', { name: 'Offer', channel: 'SMS', body: 'Hi {{first_name}}, 10% off at {{shop}}' })).id;
    ids = { yes: await customer('Asha', '01711000001'), leaves: await customer('Bina', '01711000002'), link: await customer('Chitra', '01711000003'), never: await customer('Dipa', '01711000004', []), stops: await customer('Esha', '+8801711000005') };
  });
  it('only reaches people who said yes, even when they opt out after the campaign was queued', async () => {
    const cfg = await s.api.put('/integrations', { provider: 'TWILIO', status: 'DISABLED', settings: { accountSid: 'AC1', from: '+15550001' }, secrets: { authToken: 'tok' } });
    expect(await s.api.post('/campaigns/preview', { channel: 'SMS', costPerMessage: '0.5' })).toMatchObject({ total: 5, eligible: 4, noConsent: 1, cost: '2.0000' });
    const one = await make(); await go(one); await drain(s.tenantId); expect(await sentTo(one)).toEqual([ids.yes, ids.leaves, ids.link, ids.stops].sort((a, b) => a - b));
    const sms = (await s.api.get(`/messages?campaignId=${one}`)).find((m: any) => m.customerId === ids.yes); expect(sms).toMatchObject({ address: '+8801711000001', status: 'DELIVERED' }); expect(sms.body).toMatch(/^Hi Asha, 10% off at Shop .*\nReply STOP to unsubscribe$/);
    // Queue a second campaign, then three people opt out in three different ways before it is sent.
    const two = await make({ name: 'Second' }); await go(two); const { withTenant } = await import('../src/shared/uow'), { start } = await import('../src/modules/marketing/campaigns.service'); await withTenant(s.ctx, (db) => start(db, two));
    await s.api.patch(`/customers/${ids.leaves}`, { consents: [{ channel: 'SMS', granted: false }] });
    const mine = (await s.api.get(`/messages?campaignId=${one}&limit=200`)).find((m: any) => m.customerId === ids.link).id, token = unsubscribeToken(s.tenantId, mine);
    expect((await call('GET', `/public/unsubscribe/${token}`)).data).toMatchObject({ channel: 'SMS', unsubscribed: false }); expect((await call('POST', `/public/unsubscribe/${token.slice(0, -2)}xx`)).status).toBe(404); expect((await call('POST', `/public/unsubscribe/${token}`)).data.unsubscribed).toBe(true);
    await s.api.put('/integrations', { provider: 'TWILIO', status: 'ACTIVE', settings: { accountSid: 'AC1', from: '+15550001' }, secrets: {} }); const url = cfg.webhookUrl, f: Record<string, string> = { MessageSid: 'SM9', From: '+8801711000005', Body: ' Stop ' };
    const sign = (p: Record<string, string>) => createHmac('sha1', 'tok').update(url + Object.keys(p).sort().map((k) => k + p[k]).join('')).digest('base64'), hook = (sig: string) => fetch(base + '/hooks/' + url.split('/').pop(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sig }, body: new URLSearchParams(f) });
    expect((await hook('forged')).status).toBe(401); expect((await hook(sign(f))).status).toBe(200); await s.db((db) => db.exec(`UPDATE dbo.OutboxMessages SET AvailableAt = DATEADD(MINUTE, 5, SYSUTCDATETIME()) WHERE TenantId = @tid AND Topic = 'campaign.batch' AND DispatchedAt IS NULL`)); await drain(s.tenantId);
    await s.api.put('/integrations', { provider: 'TWILIO', status: 'DISABLED', settings: { accountSid: 'AC1', from: '+15550001' }, secrets: {} }); await runSchedule('messages.tidy', s.tenantId); await drain(s.tenantId);
    expect(await sentTo(two)).toEqual([ids.yes]); const d = await s.api.get(`/campaigns/${two}`); expect(d.status).toBe('SENT'); expect(d.results).toMatchObject({ sent: 1, suppressed: 4 });
    expect((await s.api.get(`/customers/${ids.stops}/consents`))[0]).toMatchObject({ channel: 'SMS', granted: false, source: 'REPLY_STOP' });
    // Running the same work again sends nothing more.
    await s.db((db) => db.emit('campaign.batch', { campaignId: two })); await s.db((db) => db.emit('campaign.start', { campaignId: two })); await drain(s.tenantId); expect(await sentTo(two)).toEqual([ids.yes]);
  });
  it('needs a second person, respects the daily limit and budget, and credits sales', async () => {
    const boss = await s.staff('Marketing Manager', null), mine = await make({ name: 'Mine' }); await s.api.post(`/campaigns/${mine}/status`, { action: 'submit' }); expect((await s.api.raw('POST', `/campaigns/${mine}/status`, { action: 'approve' })).code).toBe('SELF_APPROVAL');
    await noQuiet(s, { maxPerCustomerPerDay: 1 }); await boss.post(`/campaigns/${mine}/status`, { action: 'approve' }); await drain(s.tenantId); expect((await s.api.get(`/campaigns/${mine}`)).reasons.map((r: any) => r.reason)).toContain('Daily message limit reached'); expect(await sentTo(mine)).toEqual([]);
    await noQuiet(s, { maxPerCustomerPerDay: 20 }); const more: number[] = []; for (let i = 0; i < 4; i++) more.push(await customer(`P${i}`, `0171200000${i}`)); const cheap = await make({ name: 'Budget', budget: '1' }); await s.api.post(`/campaigns/${cheap}/status`, { action: 'submit' }); await boss.post(`/campaigns/${cheap}/status`, { action: 'approve' }); await drain(s.tenantId);
    expect(await sentTo(cheap)).toHaveLength(2); expect((await s.api.get(`/campaigns/${cheap}`)).status).toBe('PAUSED'); await s.api.post(`/campaigns/${cheap}/status`, { action: 'cancel' }); expect((await s.api.get(`/campaigns/${cheap}`)).results.queued).toBe(0);
    const p = await product(s, { price: '500', stock: '5' }); await open(s); await sell(s, p.variantId, 1, ids.yes, [{ method: 'CARD', amount: '500' }]); await drain(s.tenantId); await drain(s.tenantId); const all = await s.api.get('/campaigns?limit=50'); expect(all.reduce((n: number, c: any) => n + (c.converted ?? 0), 0)).toBe(1);
  });
  it('checks templates, quiet hours and who may write service messages', async () => {
    expect((await s.api.raw('POST', '/templates', { name: 'Bad', channel: 'SMS', body: 'Hi {{salary}}' })).body.error.details[0].message).toContain('{{salary}} is not available'); const m = await s.staff('Marketing Manager', null), mgr = await s.staff('Cashier'); expect((await mgr.raw('GET', '/campaigns')).status).toBe(403); expect((await m.raw('GET', '/campaigns')).status).toBe(200);
    await s.api.put(`/templates/${templateId}`, { name: 'Offer', body: 'New words' }); expect((await s.api.get(`/templates/${templateId}/versions`)).map((v: any) => v.version)).toEqual([2, 1]);
    expect(quietUntil(new Date('2026-12-23T16:00:00Z'), 'Asia/Kathmandu', 21, 8)!.toISOString()).toBe('2026-12-24T02:15:00.000Z'); expect(quietUntil(new Date('2026-12-23T06:00:00Z'), 'Asia/Kathmandu', 21, 8)).toBeNull();
  });
});

describe('payment links and webhooks', () => {
  const real = outbound.fetch; afterEach(() => { outbound.fetch = real; });
  /** A small stand-in for Stripe's API. */
  function stripe(o: { paid?: string; currency?: string } = {}) { const calls: { url: string; body: string; key: string | null }[] = []; let ref = ''; outbound.fetch = async (url, init) => { const h = new Headers(init.headers); calls.push({ url, body: String(init.body ?? ''), key: h.get('idempotency-key') }); const b = new URLSearchParams(String(init.body ?? '')); let j: any;
    if (url.endsWith('/checkout/sessions')) { ref = b.get('client_reference_id')!; o.paid ??= b.get('line_items[0][price_data][unit_amount]')!; j = { id: 'cs_1', url: 'https://checkout.stripe.com/c/cs_1' }; } else if (url.includes('/checkout/sessions/')) j = { id: 'cs_1', client_reference_id: ref, payment_status: 'paid', amount_total: Number(o.paid), currency: o.currency ?? 'usd', payment_intent: 'pi_1' }; else if (url.endsWith('/refunds')) j = { id: 're_1', status: 'succeeded' }; else j = {}; return new Response(JSON.stringify(j), { status: 200 }); }; return calls; }
  const connect = (s: Shop) => s.api.put('/integrations', { provider: 'STRIPE', secrets: { secretKey: 'sk_test_1', webhookSecret: 'whsec_1' } });
  const hook = (url: string, body: any, secret = 'whsec_1', at = Math.floor(Date.now() / 1000)) => { const raw = JSON.stringify(body); return fetch(base + '/hooks/' + url.split('/').pop(), { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${raw}`).digest('hex')}` }, body: raw }); };
  const order = async (s: Shop) => { const p = await product(s, { price: '10', stock: '10' }), c = await s.api.post('/customers', { name: 'Ann' }); return s.api.post('/orders', { customerId: c.id, fulfilment: 'PICKUP', items: [{ variantId: p.variantId, quantity: 2 }] }, idem()); };
  const done = { id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_1' } } };
  it('a payment webhook delivered many times records the money once, and a cancelled order refunds it once', async () => {
    const s = await shop('US'), calls = stripe(), cfg = await connect(s), o = await order(s); expect(JSON.stringify(cfg)).not.toContain('whsec_1'); expect(JSON.stringify(await s.api.get('/integrations'))).not.toContain('sk_test'); expect(cfg.savedSecrets).toEqual(['secretKey', 'webhookSecret']);
    const link = await s.api.post(`/orders/${o.id}/payment-requests`, { integrationId: cfg.id }); expect(link).toMatchObject({ status: 'PENDING', amount: o.total }); expect((await s.api.raw('POST', `/orders/${o.id}/payment-requests`, { integrationId: cfg.id })).code).toBe('ALREADY_PAID');
    expect((await hook(cfg.webhookUrl, done, 'wrong')).status).toBe(401); expect((await hook(cfg.webhookUrl, done, 'whsec_1', Math.floor(Date.now() / 1000) - 900)).status).toBe(401);
    const sent = await Promise.all([1, 2, 3, 4, 5].map(() => hook(cfg.webhookUrl, done))); expect(sent.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]); await drain(s.tenantId); await hook(cfg.webhookUrl, { ...done, id: 'evt_2' }); await drain(s.tenantId);
    const events = await s.api.get('/webhook-events'); expect(events.map((e: any) => [e.eventKey, e.status, e.duplicates])).toEqual([['evt_2', 'PROCESSED', 0], ['evt_1', 'PROCESSED', 4]]); await s.api.post(`/webhook-events/${events[1].id}/replay`); await drain(s.tenantId); await call('POST', `/public/pay/${link.url.split('/').pop()}/check`);
    const paid = await s.api.get(`/orders/${o.id}`); expect(paid.payments).toHaveLength(1); expect(paid.paidTotal).toBe(o.total); expect(await account(s, 'DEPOSITS')).toBe(-Number(o.total));
    await s.api.post(`/orders/${o.id}/actions`, { action: 'cancel' }); await drain(s.tenantId); await runSchedule('payments.reconcile', s.tenantId); const refunds = calls.filter((c) => c.url.endsWith('/refunds')); expect(refunds).toHaveLength(1); expect(refunds[0].body).toContain('payment_intent=pi_1');
    expect((await s.api.get('/refunds'))[0]).toMatchObject({ status: 'COMPLETED', reference: 're_1' }); expect(await account(s, 'DEPOSITS')).toBe(0); expect(await account(s, 'CARD')).toBe(0);
  });
  it('money that does not match the order waits for a person instead of being recorded', async () => {
    const s = await shop('US'); stripe({ paid: '100' }); const cfg = await connect(s), o = await order(s), link = await s.api.post(`/orders/${o.id}/payment-requests`, { integrationId: cfg.id }); await hook(cfg.webhookUrl, done); await drain(s.tenantId);
    expect((await s.api.get(`/orders/${o.id}/payment-requests`))[0]).toMatchObject({ id: link.id, status: 'REVIEW' }); expect((await s.api.get(`/orders/${o.id}`)).payments).toHaveLength(0); expect((await s.api.get('/notifications')).some((n: any) => n.title.includes('needs a decision'))).toBe(true);
  });
  it('Khalti and eSewa: amounts in paisa, a signed form, and refunds passed to a person', async () => {
    const s = await shop('NP'); await open(s); const sent: any[] = []; outbound.fetch = async (url, init) => { sent.push([url, init.body && JSON.parse(String(init.body))]); return new Response(JSON.stringify(url.includes('initiate') ? { pidx: 'px1', payment_url: 'https://test-pay.khalti.com/?pidx=px1' } : { pidx: 'px1', status: 'Completed', total_amount: 2000, transaction_id: 'KT1' })); };
    const k = await s.api.put('/integrations', { provider: 'KHALTI', secrets: { secretKey: 'k' } }), e = await s.api.put('/integrations', { provider: 'ESEWA', settings: { productCode: 'EPAYTEST' }, secrets: { secretKey: '8gBm/:&EnhH.1/q' } }), o = await order(s);
    const link = await s.api.post(`/orders/${o.id}/payment-requests`, { integrationId: k.id }); expect(sent[0][0]).toBe('https://dev.khalti.com/api/v2/epayment/initiate/'); expect(sent[0][1].amount).toBe(2000); expect((await call('POST', `/public/pay/${link.url.split('/').pop()}/check`)).data.status).toBe('PAID');
    await s.api.post(`/orders/${o.id}/actions`, { action: 'cancel' }); await drain(s.tenantId); const r = (await s.api.get('/refunds'))[0]; expect(r.status).toBe('FAILED'); expect(r.error).toContain('dashboard'); await s.api.post(`/refunds/${r.id}/settle`, { reference: 'manual-1' }); expect((await s.api.get('/refunds'))[0].status).toBe('COMPLETED');
    const o2 = await order(s), l2 = await s.api.post(`/orders/${o2.id}/payment-requests`, { integrationId: e.id }), token = l2.url.split('/').pop(), page = (await call('GET', `/public/pay/${token}`)).data; expect(page.form.fields.signature).toBe(createHmac('sha256', '8gBm/:&EnhH.1/q').update(`total_amount=20,transaction_uuid=${token},product_code=EPAYTEST`).digest('base64'));
  });
  it('WhatsApp: address check, and reports that arrive out of order never move a message backwards', async () => {
    const s = await shop('BD'); await noQuiet(s); outbound.fetch = async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] })); const cfg = await s.api.put('/integrations', { provider: 'WHATSAPP_CLOUD', settings: { phoneNumberId: '1' }, secrets: { accessToken: 'a', appSecret: 'app', verifyToken: 'v' } }), path = '/hooks/' + cfg.webhookUrl.split('/').pop();
    expect(await (await fetch(`${base}${path}?hub.mode=subscribe&hub.verify_token=v&hub.challenge=123`)).text()).toBe('123'); expect((await fetch(`${base}${path}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=123`)).status).toBe(401);
    const c = await s.api.post('/customers', { name: 'Asha', phone: '01711000001', consents: [{ channel: 'WHATSAPP', granted: true }] }), t = await s.api.post('/templates', { name: 'W', channel: 'WHATSAPP', body: 'Hi {{name}}', providerTemplate: 'hello' }); await s.api.post(`/customers/${c.id}/messages`, { templateId: t.id }); await drain(s.tenantId);
    const report = async (status: string) => { const raw = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status }] } }] }] }); await fetch(base + path, { method: 'POST', headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'app').update(raw).digest('hex')}` }, body: raw }); await drain(s.tenantId); return (await s.api.get('/messages'))[0].status; };
    expect(await report('read')).toBe('READ'); expect(await report('delivered')).toBe('READ'); expect(await report('failed')).toBe('READ');
  });
  it('never sends requests into our own network', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '172.20.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fd00::1', '0.0.0.0', '100.64.0.1']) expect(isPublicAddress(ip), ip).toBe(false); expect(isPublicAddress('8.8.8.8')).toBe(true);
    const s = await shop('BD'); for (const url of ['http://example.com/x', 'https://localhost/x', 'https://169.254.169.254/latest', 'https://2130706433/', 'https://user:pw@example.com/', 'https://[::1]/']) expect((await s.api.raw('PUT', '/integrations', { provider: 'HTTP_SMS', settings: { url, template: '{}' }, secrets: { key: 'k' } })).status, url).toBe(400);
  });
});
