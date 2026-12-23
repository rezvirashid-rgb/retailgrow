import { withPlatform, withTenant } from '../shared/uow';
import { expireOrders } from '../modules/sales/orders.service';
import { cleanup } from './jobs.repo';
import { sendSystemMail } from './mailer';
import { every, on } from './registry';
// These modules register their own event handlers and schedules.
import '../modules/crm/crm.service';
import '../modules/developer/developer.service';
import '../modules/integrations/integrations.service';
import '../modules/marketing/campaigns.service';
import '../modules/marketing/delivery.service';
import '../modules/marketing/loyalty.service';
import '../modules/notifications/notifications.service';
import '../modules/reports/reports.service';
import '../modules/shop/messages';
import '../modules/shop/shop.service';

on('email.system', async (_ctx, p) => { await sendSystemMail(p); });
every('cleanup', 24 * 60, (ctx) => withPlatform(ctx, cleanup));
every('orders.expire', 15, (ctx) => withTenant(ctx, expireOrders));
