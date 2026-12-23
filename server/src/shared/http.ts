import { Router, type Request, type Response } from 'express';
import { z, type ZodType } from 'zod';
import type { Permission } from '@rf/shared';
import { requireFeature, requireKey, requirePlatform, requireUser } from '../middleware/auth';
import { can, type Ctx } from './context';
import { badRequest, forbidden } from './errors';
import { once } from './idempotency.repo';
import { toCsv } from './csv';
import { withTenant, type PageQuery, type Uow } from './uow';

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(200).default(25),
  sort: z.string().max(40).optional(), dir: z.enum(['asc', 'desc']).optional(), search: z.string().trim().max(100).optional(), format: z.enum(['json', 'csv']).default('json'),
});
export const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const amount = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d{1,11}(\.\d{1,4})?$/.test(v), 'Enter a valid amount');
export const quantity = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d{1,8}(\.\d{1,3})?$/.test(v) && Number(v) > 0, 'Enter a quantity above zero');
export const quantity0 = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d{1,8}(\.\d{1,3})?$/.test(v), 'Enter a valid quantity');
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');
export const text = (max: number) => z.string().trim().min(1, 'Required').max(max);
/** Empty text clears the field; a missing field is left alone, so partial updates never wipe data. */
export const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v === undefined ? undefined : v || null));
export const rowVer = z.string().regex(/^[0-9a-f]{16}$/i).nullish();

type Out<S> = S extends ZodType<infer O> ? O : undefined;
export interface Handler<B, Q> { db: Uow; /** Result of `before`. */ pre: any; ctx: Ctx; body: B; query: Q; params: Record<string, number>; raw: Record<string, string>; req: Request; res: Response }
export interface RouteDef<B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined> {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete'; path: string; tag: string; summary: string;
  /** Any one of these permissions. Omit only for `auth: 'self'` routes. */
  perm?: Permission | Permission[]; auth?: 'user' | 'self' | 'public' | 'platform' | /** An API key of another system. */ 'key'; feature?: string;
  body?: B; query?: Q; list?: boolean;
  /** 'required' = the client must send Idempotency-Key. All other writes honour the header if present. */
  idempotency?: 'required'; status?: number;
  /** Runs before the transaction opens. Anything that needs its own transaction (PIN checks) or the network goes here, never inside the handler. */
  before?: (h: { ctx: Ctx; body: Out<B>; params: Record<string, number> }) => Promise<unknown>;
  /** Called inside a tenant transaction, except for public/platform routes which open their own. */
  handler: (h: Handler<Out<B>, Q extends ZodType ? Out<Q> & PageQuery : PageQuery>) => Promise<unknown>;
}
export const registry: (RouteDef<any, any> & { full: string })[] = [];
export class Raw { constructor(readonly send: (res: Response) => void) {} }

/** Plain words for the checks that have no message of their own. */
z.config({ customError: (i: any) => {
  if (i.code === 'invalid_type') return i.input === undefined || i.input === null || i.input === '' ? (i.expected === 'number' || i.expected === 'int' ? 'Enter a number' : 'Required') : i.expected === 'number' || i.expected === 'int' ? 'Enter a whole number' : 'This is not in the right form';
  if (i.code === 'too_small') return i.origin === 'string' ? (Number(i.minimum) === 1 ? 'Required' : `Use at least ${i.minimum} characters`) : i.origin === 'array' ? `Add at least ${i.minimum}` : i.inclusive === false ? `Enter more than ${i.minimum}` : `Enter ${i.minimum} or more`;
  if (i.code === 'too_big') return i.origin === 'string' ? `Use at most ${i.maximum} characters` : i.origin === 'array' ? `Use at most ${i.maximum}` : `Enter ${i.maximum} or less`;
  if (i.code === 'invalid_value') return 'Choose one from the list';
  if (i.code === 'invalid_format') return i.format === 'email' ? 'Enter a valid email' : i.format === 'date' ? 'Enter a date' : 'This is not in the right form';
  return undefined;
} });

const parse = (schema: ZodType, v: unknown) => {
  const r = schema.safeParse(v);
  if (!r.success) throw badRequest('Please check the highlighted fields', r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  return r.data;
};

export function defineRoutes(prefix: string) {
  const router = Router();
  const route = <B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined>(def: RouteDef<B, Q>): void => {
    const auth = def.auth ?? 'user';
    if ((auth === 'user' || auth === 'key') && !def.perm) throw new Error(`${def.method} ${prefix}${def.path} needs a permission`);
    registry.push({ ...(def as any), full: `/api/v1${prefix}${def.path}` });
    const guards = auth === 'public' ? [] : auth === 'platform' ? [requirePlatform] : auth === 'key' ? [requireKey] : [requireUser];
    router[def.method](def.path, ...guards, async (req: Request, res: Response) => {
      const ctx = (req as any).ctx as Ctx;
      if (def.perm && !([] as Permission[]).concat(def.perm).some((p) => can(ctx, p))) throw forbidden();
      if (def.feature) requireFeature(ctx, def.feature);
      const params: Record<string, number> = {}, raw = req.params as Record<string, string>;
      for (const k in raw) if (/^id$|Id$/.test(k)) params[k] = parse(id, raw[k]) as number;
      const body = def.body ? parse(def.body, req.body ?? {}) : undefined;
      const query: any = { ...(def.list ? parse(pageQuery, req.query) as object : {}), ...(def.query ? parse(def.query, req.query) as object : {}) };
      const csv = def.list && query.format === 'csv';
      if (csv) { if (!can(ctx, 'data.export')) throw forbidden('You do not have permission to export data'); query.page = 1; query.limit = 10000; }

      const pre = def.before ? await def.before({ ctx, body: body as any, params }) : undefined;
      const call = (db: Uow) => (def.handler as any)({ db, pre, ctx, body, query, params, raw, req, res });
      let result: any;
      if (auth === 'public' || auth === 'platform') result = await call(undefined as any);
      else {
        const idem = req.get('idempotency-key');
        if (idem && (idem.length < 8 || idem.length > 100)) throw badRequest('Idempotency-Key must be 8 to 100 characters');
        if (def.idempotency === 'required' && !idem) throw badRequest('Idempotency-Key header is required');
        result = await withTenant(ctx, async (db) => {
          if (csv) await db.audit('EXPORT', def.tag, null, { after: { path: req.path, query: { ...query } } });
          if (def.method === 'get' || !idem) return call(db);
          const o = await once(db, `${ctx.userId ?? `key${ctx.keyId}`}:${def.method}:${prefix}${def.path}:${Object.values(raw).join(',')}`.slice(0, 120), idem, body, () => call(db));
          if (o.replayed) res.setHeader('Idempotent-Replay', 'true');
          return o.result;
        });
      }
      if (result instanceof Raw) return void result.send(res);
      const paged = result && typeof result === 'object' && Array.isArray(result.rows) && result.meta;
      if (csv) { res.type('text/csv').attachment(`${def.tag.toLowerCase().replace(/\W+/g, '-')}.csv`).send(toCsv(paged ? result.rows : result)); return; }
      res.status(def.status ?? 200).json({ success: true, data: (paged ? result.rows : result) ?? null, message: null, meta: paged ? { ...result.meta, ...(result.extra ?? {}) } : null, error: null, correlationId: (req as any).correlationId });
    });
  };
  return { router, route };
}
