import { randomUUID } from 'node:crypto';
import { logger } from '../shared/logger';
import { systemCtx, type Ctx } from '../shared/context';
import { withPlatform } from '../shared/uow';
import { platformCtx } from '../middleware/auth';
import * as repo from './jobs.repo';

export interface JobMeta { key: string; attempt: number }
/** Handlers may run more than once for the same message, so each must be safe to repeat. */
export type Handler = (ctx: Ctx, payload: any, meta: JobMeta) => Promise<void>;
const handlers = new Map<string, Handler>();
export const on = (topic: string, h: Handler) => { if (handlers.has(topic)) throw new Error(`Duplicate handler for ${topic}`); handlers.set(topic, h); };
export interface Schedule { name: string; everyMinutes: number; run: (ctx: Ctx) => Promise<unknown> }
export const schedules: Schedule[] = [];
export const every = (name: string, everyMinutes: number, run: Schedule['run']) => { schedules.push({ name, everyMinutes, run }); };

const platform = () => platformCtx(null, 'Jobs', `jobs-${randomUUID().slice(0, 8)}`, null);
export async function runMessage(m: { tenantId: number; id: number; topic: string; payload: any }, attempt = 1, final = true) {
  const h = handlers.get(m.topic), key = `${m.tenantId}:${m.id}`;
  if (!h) { logger.warn({ topic: m.topic }, 'no handler for topic'); return; }
  try { await h(systemCtx(m.tenantId, `msg-${key}`), m.payload, { key, attempt }); }
  catch (e: any) {
    if (final) await withPlatform(platform(), (db) => repo.recordFailure(db, m.topic, key, m.tenantId, attempt, String(e?.message ?? e)));
    throw e;
  }
}
/** Moves committed messages to the queue. A crash between the two steps repeats a message; it never loses one. */
export async function relay(send: (m: any) => Promise<unknown>, limit = 100): Promise<number> {
  return withPlatform(platform(), async (db) => {
    const rows = await repo.pending(db, limit);
    for (const m of rows) await send(m);
    if (rows.length) await repo.markDispatched(db, rows);
    return rows.length;
  });
}
/** Runs a schedule for every active tenant. One tenant's failure does not stop the others. */
export async function runSchedule(name: string, onlyTenant?: number) {
  const s = schedules.find((x) => x.name === name);
  if (!s) return;
  const ids = onlyTenant ? [onlyTenant] : await withPlatform(platform(), repo.activeTenants);
  for (const t of ids) {
    try { await s.run(systemCtx(t, `sched-${name}-${t}`)); }
    catch (e: any) { logger.error({ err: e, schedule: name, tenantId: t }, 'schedule failed'); await withPlatform(platform(), (db) => repo.recordFailure(db, name, null, t, 1, String(e?.message ?? e))).catch(() => {}); if (onlyTenant) throw e; }
  }
}
/** Processes everything queued right now in this process. Used by tests and the seed script. */
export async function drain(tenantId?: number): Promise<number> {
  let n = 0;
  for (;;) {
    const batch: any[] = [];
    await withPlatform(platform(), async (db) => { const rows = await repo.pending(db, 200, tenantId); batch.push(...rows); if (rows.length) await repo.markDispatched(db, rows); });
    if (!batch.length) return n;
    for (const m of batch) { await runMessage(m); n++; }
  }
}
