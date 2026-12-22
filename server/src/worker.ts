import { Queue, Worker } from 'bullmq';
import { closePools } from './config/db';
import { closeRedis, queueConnection } from './config/redis';
import { logger } from './shared/logger';
import './jobs';
import { relay, runMessage, runSchedule, schedules } from './jobs/registry';

const connection = queueConnection(), QUEUE = 'retailflow', ATTEMPTS = 6;
const queue = new Queue(QUEUE, { connection, defaultJobOptions: { attempts: ATTEMPTS, backoff: { type: 'exponential', delay: 5000, jitter: 0.5 }, removeOnComplete: 1000, removeOnFail: 5000 } });
const worker = new Worker(QUEUE, async (job) => {
  if (job.name === 'schedule') return runSchedule(job.data.name);
  return runMessage(job.data, job.attemptsMade + 1, job.attemptsMade + 1 >= ATTEMPTS);
}, { connection, concurrency: 10 });
worker.on('failed', (j, e) => logger.error({ job: j?.name, topic: j?.data?.topic, attempt: j?.attemptsMade, err: e }, 'job failed'));
worker.on('error', (e) => logger.error({ err: e }, 'worker error'));

for (const s of schedules) await queue.upsertJobScheduler(s.name, { every: s.everyMinutes * 60_000 }, { name: 'schedule', data: { name: s.name }, opts: { attempts: 1 } });
for (const old of await queue.getJobSchedulers()) if (old.key && !schedules.some((s) => s.name === old.key)) await queue.removeJobScheduler(old.key);

let stopping = false;
const loop = (async () => {
  while (!stopping) {
    // The outbox id is the job id, so sending the same message twice queues it once.
    const n = await relay((m) => queue.add('message', m, { jobId: `outbox-${m.tenantId}-${m.id}` })).catch((e) => { logger.error({ err: e }, 'relay failed'); return 0; });
    if (!n) await new Promise((r) => setTimeout(r, 1000));
  }
})();
logger.info(`worker started with ${schedules.length} schedules`);
async function shutdown() {
  if (stopping) return; stopping = true;
  setTimeout(() => process.exit(1), 25_000).unref();
  await loop; await worker.close(); await queue.close(); await closePools(); await closeRedis(); logger.flush(() => process.exit(0));
}
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
