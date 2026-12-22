import { withPlatform } from '../shared/uow';
import { cleanup } from './jobs.repo';
import { sendSystemMail } from './mailer';
import { every, on } from './registry';

on('email.system', async (_ctx, p) => { await sendSystemMail(p); });
every('cleanup', 24 * 60, (ctx) => withPlatform(ctx, cleanup));
