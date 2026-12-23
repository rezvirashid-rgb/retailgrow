import { createServer } from 'node:http';
import { Server } from 'node:net';
import { createApp, state } from './app';
import { closePools } from './config/db';
import { closeRedis } from './config/redis';
import { env } from './config/env';
import { flushHits } from './modules/shop/shop.service';
import { logger } from './shared/logger';
import { idle } from './shared/uow';

const server = createServer(createApp());
server.keepAliveTimeout = 65_000;
setInterval(() => { flushHits().catch((e) => logger.error({ err: e }, 'visit counters were not saved')); }, 10_000).unref();
server.listen(env.PORT, () => logger.info(`API listening on ${env.PORT}`));
/** Report not ready, serve a little longer with closing connections, let running work finish, then close the pools. */
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return; stopping = true; state.draining = true;
  logger.info(`${signal}: draining`);
  setTimeout(() => { logger.error('drain timed out'); process.exit(1); }, 25_000).unref();
  await new Promise((r) => setTimeout(r, env.DRAIN_SECONDS * 1000));
  // The plain socket close only stops new connections. The HTTP one would also cut those that connected but have not spoken yet.
  Server.prototype.close.call(server, async () => { await idle(); await closePools(); await closeRedis(); logger.info('stopped'); logger.flush(() => process.exit(0)); });
  setInterval(() => server.closeIdleConnections(), 1000).unref(); await flushHits().catch(() => {});
}
process.on('SIGTERM', () => shutdown('SIGTERM')); process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => logger.error({ err: e }, 'unhandled rejection'));
