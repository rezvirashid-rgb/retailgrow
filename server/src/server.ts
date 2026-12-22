import { createServer } from 'node:http';
import { createApp, state } from './app';
import { closePools } from './config/db';
import { closeRedis } from './config/redis';
import { env } from './config/env';
import { logger } from './shared/logger';

const server = createServer(createApp());
server.keepAliveTimeout = 65_000;
server.listen(env.PORT, () => logger.info(`API listening on ${env.PORT}`));
/** Stop taking traffic, let running requests finish, then close the pool. */
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return; stopping = true; state.draining = true;
  logger.info(`${signal}: draining`);
  setTimeout(() => { logger.error('drain timed out'); process.exit(1); }, 25_000).unref();
  server.close(async () => { await closePools(); await closeRedis(); logger.info('stopped'); logger.flush(() => process.exit(0)); });
  server.closeIdleConnections();
}
process.on('SIGTERM', () => shutdown('SIGTERM')); process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => logger.error({ err: e }, 'unhandled rejection'));
