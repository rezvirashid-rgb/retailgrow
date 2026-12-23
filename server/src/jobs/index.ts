import { withPlatform, withTenant } from '../shared/uow';
import { expireOrders } from '../modules/sales/orders.service';
import { cleanup } from './jobs.repo';
import { sendSystemMail } from './mailer';
import { every, on } from './registry';

on('email.system', async (_ctx, p) => { await sendSystemMail(p); });
every('cleanup', 24 * 60, (ctx) => withPlatform(ctx, cleanup));
every('orders.expire', 15, (ctx) => withTenant(ctx, expireOrders));
