import { D } from '@rf/shared';
import { every, on } from '../../jobs/registry';
import { sendSystemMail } from '../../jobs/mailer';
import { decrypt } from '../../shared/crypto';
import type { Ctx } from '../../shared/context';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import { entityContext } from '../countries/countries.service';
import * as integrations from '../integrations/integrations.repo';
import { configOf } from '../integrations/integrations.service';
import { messageProviders } from '../integrations/providers';
import { notifyHolders } from '../notifications/notifications.service';
import { normalizePhone } from '../customers/customers.service';
import { shopUrl } from './host';
import { settingsOf } from './settings';
import * as repo from './shop.repo';

interface Letter { channel: 'EMAIL' | 'SMS'; to: string; subject: string; body: string; key: string }
/** Goes out through the business's own mail or SMS account. Email falls back to the system's; a text message without an account is not sent. */
async function deliver(ctx: Ctx, m: Letter) {
  const cfg = await withTenant(ctx, (db) => integrations.active(db, m.channel)), p = messageProviders.find((x) => x.code === cfg?.provider);
  if (cfg && p) await p.send({ to: m.to, subject: m.channel === 'EMAIL' ? m.subject : null, body: m.body, providerTemplate: null, language: 'en', variables: [], unsubscribeUrl: null, idempotencyKey: m.key }, configOf(cfg));
  else if (m.channel === 'EMAIL') await sendSystemMail({ to: m.to, subject: m.subject, text: m.body });
}
const address = async (db: Uow, shop: Row) => shopUrl(shop.slug, (await repo.domains(db, shop.id)).find((d) => d.verifiedAt)?.host);
on('shop.code', async (ctx, p, { key }) => {
  const shop = await withTenant(ctx, (db) => db.get('OnlineShops', p.shopId)), code = decrypt(p.sealed, `code:${ctx.tenantId}`);
  await deliver(ctx, { channel: p.channel, to: p.to, subject: `${code} is your ${shop.name} code`, body: `${code} is your code for ${shop.name}. It works for 10 minutes. Never share it with anyone.`, key });
});
const WORDS: Record<string, (o: Row) => { subject: string; text: string } | null> = {
  NEW: (o) => ({ subject: `We have your order ${o.number}`, text: o.paymentClaim ? 'Thank you. We are checking your payment and will confirm it soon.' : o.payOnDelivery ? 'Thank you. Please have the payment ready when it arrives.' : 'Thank you for your order.' }),
  PACKED: (o) => ({ subject: `Order ${o.number} is packed`, text: o.fulfilment === 'PICKUP' ? 'Your order is packed and ready to collect.' : 'Your order is packed and will leave soon.' }),
  SHIPPED: (o) => ({ subject: `Order ${o.number} is on its way`, text: `Your order is on its way${o.courier ? ` with ${o.courier}` : ''}${o.trackingNo ? `. Tracking number: ${o.trackingNo}` : ''}.` }),
  COMPLETED: (o) => ({ subject: `Order ${o.number} is complete`, text: 'We hope you like it. You can review what you bought on our site.' }),
  CANCELLED: (o) => ({ subject: `Order ${o.number} was cancelled`, text: 'Your order was cancelled. If you have already paid, the shop will return your money.' }),
  UNPAID: (o) => ({ subject: `We could not find your payment for ${o.number}`, text: 'We could not match the transaction ID you gave us. Please open your order to pay again, or call us.' }),
};
async function tell(ctx: Ctx, orderId: number, what: string, key: string) {
  const m = await withTenant(ctx, async (db): Promise<Letter | null> => {
    const o = await db.get('Orders', orderId), w = o.shopId ? WORDS[what]?.(o) : null; if (!w) return null; const shop = await db.get('OnlineShops', o.shopId), { pack } = await entityContext(db, shop.legalEntityId), link = `${await address(db, shop)}/order/${o.publicToken}`;
    const norm = normalizePhone(o.contactPhone, pack.phonePrefix); if (!o.contactEmail && !norm) return null;
    if (!o.contactEmail) return { channel: 'SMS', to: /^\s*\+/.test(o.contactPhone) ? `+${o.contactPhone.replace(/\D/g, '')}` : `${pack.phonePrefix}${norm}`, subject: w.subject, body: `${shop.name}: ${w.subject}. ${link}`, key };
    return { channel: 'EMAIL', to: o.contactEmail, subject: w.subject, body: `Hello ${o.contactName},\n\n${w.text}\n\nTotal: ${pack.currency.symbol} ${D(o.total).toFixed(pack.currency.decimals)}\nSee your order: ${link}\n\n${shop.name}`, key };
  }); if (m) await deliver(ctx, m);
}
on('order.created', (ctx, p, { key }) => tell(ctx, p.orderId, 'NEW', key));
on('order.status', (ctx, p, { key }) => tell(ctx, p.orderId, p.status, key));
on('shop.claim_refused', (ctx, p, { key }) => tell(ctx, p.orderId, 'UNPAID', key));
on('review.created', (ctx, p) => withTenant(ctx, async (db) => { const r = await db.find('Reviews', p.reviewId); if (r?.status === 'PENDING') await notifyHolders(db, 'shop.manage', null, { type: 'ORDER', title: `A customer wrote a review (${r.rating} of 5)`, link: '/online/reviews', key: `review:${r.id}` }); }));
on('order.created', (ctx, p) => withTenant(ctx, async (db) => { const o = await db.get('Orders', p.orderId), c = o.paymentClaim; if (c) await notifyHolders(db, 'orders.write', o.storeId, { type: 'ORDER', title: `Check the payment for ${o.number}`, body: `The customer says they paid by ${c.method}, transaction ID ${c.reference}.`, link: '/orders', key: `claim:${o.id}` }); }));
/** One reminder about a bag that was left, only to people who asked for it. */
every('shop.reminders', 30, async (ctx) => {
  for (const c of await withTenant(ctx, repo.left)) {
    const m = await withTenant(ctx, async (db): Promise<Letter | null> => { const shop = await db.get('OnlineShops', c.shopId); await db.update('Carts', c.id, { RemindedAt: new Date() }); return settingsOf(shop.settings).reminders ? { channel: 'EMAIL', to: c.email, subject: `Your bag at ${shop.name} is waiting`, body: `You left something in your bag. It is still there:\n${await address(db, shop)}/bag\n\nWe will not remind you again about this bag.\n\n${shop.name}`, key: `cart:${ctx.tenantId}:${c.id}` } : null; }); if (m) await deliver(ctx, m);
  }
});
