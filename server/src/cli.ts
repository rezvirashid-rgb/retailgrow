import { randomBytes } from 'node:crypto';
import { closePools } from './config/db';
import { closeRedis } from './config/redis';
import { migrate } from './database/migrate';

/** Setup and care tasks: `migrate`, `admin <email> [name]`, `seed`, `backup` and `drill`. Run as `npm run <task>`, or `node dist/cli.js <task>` in the image. */
const [task, ...args] = process.argv.slice(2);
const tasks: Record<string, () => Promise<void>> = {
  migrate: () => migrate(),
  async admin() {
    const [email, ...name] = args;
    if (!/^\S+@\S+\.\S+$/.test(email ?? '')) throw new Error('Usage: admin <email> [name]');
    const { createAdmin } = await import('./modules/platform/platform.service'), given = process.env.PLATFORM_ADMIN_PASSWORD, password = given || randomBytes(15).toString('base64url');
    await createAdmin(email.toLowerCase(), name.join(' ') || 'Platform admin', password);
    console.log(`Platform admin ${email} is ready. Sign in at /admin.${given ? '' : `\nPassword, shown only now: ${password}`}`);
  },
  async backup() { await (await import('./database/backup')).backup(); },
  /** Proves that a backup can be used: takes one (or uses the file given), restores it beside the live database and checks it. */
  async drill() {
    const b = await import('./database/backup'), from = Date.now(), r = await b.drill(args[0] ?? await b.backup());
    console.log(`${r.tenants} businesses, ${r.tables} tables and ${r.rows} rows restored and checked in ${Math.round((Date.now() - from) / 1000)} s`);
    if (r.problems.length) throw new Error(`The restored copy has problems:\n${r.problems.join('\n')}`); console.log('Books balance and stock matches its movements in the restored copy.');
  },
  /** Fills an empty database with a demo business. Its passwords are published, so production refuses unless SEED_DEMO=true. */
  async seed() { await import('./database/seed'); },
};
try {
  if (!Object.hasOwn(tasks, task)) throw new Error(`Choose a task: ${Object.keys(tasks).join(', ')}`);
  await tasks[task](); await closePools(); await closeRedis(); process.exit(0);
} catch (e) { console.error((e as Error).message ?? e); process.exit(1); }
