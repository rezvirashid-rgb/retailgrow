import sql from 'mssql';
import { Decimal } from 'decimal.js';
import type { Permission } from '@rf/shared';
import { appPool, platformPool } from '../config/db';
import { storesFor, type Ctx } from './context';
import { conflict, notFound, translateDbError } from './errors';

export type Row = Record<string, any>;
export type Params = Record<string, unknown>;
export interface PageQuery { page: number; limit: number; sort?: string; dir?: 'asc' | 'desc'; search?: string }
export interface Page<T = Row> { rows: T[]; meta: { page: number; limit: number; total: number } }

const IDENT = /^[A-Za-z][A-Za-z0-9]*$/;
const ident = (n: string) => { if (!IDENT.test(n)) throw new Error(`Unsafe identifier: ${n}`); return `[${n}]`; };
const camel = (k: string) => (k === k.toUpperCase() ? k.toLowerCase() : k[0].toLowerCase() + k.slice(1));

/** DB row → API shape: camelCase names; FooJson columns are parsed and exposed as foo. */
function mapRow(r: Row): Row {
  const out: Row = {};
  for (const k in r) {
    if (k.endsWith('Json')) out[camel(k.slice(0, -4))] = r[k] == null ? null : JSON.parse(r[k]);
    else out[camel(k)] = r[k];
  }
  return out;
}
function bind(req: sql.Request, name: string, v: unknown): void {
  if (v === undefined || v === null) req.input(name, sql.NVarChar(1), null);
  else if (Decimal.isDecimal(v)) req.input(name, sql.Decimal(19, 4), (v as Decimal).toNumber());
  else if (typeof v === 'number') req.input(name, Number.isInteger(v) ? sql.BigInt : sql.Decimal(19, 4), v);
  else if (typeof v === 'boolean') req.input(name, sql.Bit, v);
  else if (v instanceof Date) req.input(name, sql.DateTime2(7), v);
  else { const s = typeof v === 'string' ? v : JSON.stringify(v); req.input(name, s.length > 4000 ? sql.NVarChar(sql.MAX) : sql.NVarChar(4000), s); }
}
const REDACT = /password|pin$|pinhash|secret|token|bank|hash|enc$/i;
const redact = (v: any): any => (v && typeof v === 'object' && !(v instanceof Date) && !Decimal.isDecimal(v)
  ? Array.isArray(v) ? v.map(redact) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, REDACT.test(k) && x != null ? '[redacted]' : redact(x)])) : v);

/**
 * One unit of work = one SQL transaction bound to one tenant.
 * All data access goes through here, so the tenant context can never be missing or belong to someone else.
 */
export class Uow {
  readonly afterCommit: (() => void)[] = [];
  constructor(private readonly tx: sql.Transaction, readonly ctx: Ctx) {}

  private async raw(text: string, params: Params): Promise<sql.IResult<any>> {
    const req = new sql.Request(this.tx);
    bind(req, 'tid', this.ctx.tenantId);
    for (const k in params) bind(req, k, params[k]);
    return req.query(text);
  }
  /** Every query can use @tid, the tenant of this unit of work. */
  async q<T = Row>(text: string, params: Params = {}): Promise<T[]> { return ((await this.raw(text, params)).recordset ?? []).map(mapRow) as T[]; }
  async one<T = Row>(text: string, params: Params = {}): Promise<T | undefined> { return (await this.q<T>(text, params))[0]; }
  async exec(text: string, params: Params = {}): Promise<number> { return (await this.raw(text, params)).rowsAffected.reduce((a, b) => a + b, 0); }

  async insert(table: string, values: Params): Promise<number> {
    const v: Params = { TenantId: this.ctx.tenantId, ...values }, cols = Object.keys(v).filter((k) => v[k] !== undefined);
    const r = await this.raw(`INSERT dbo.${ident(table)} (${cols.map(ident)}) OUTPUT inserted.Id VALUES (${cols.map((c) => `@${c}`)})`, Object.fromEntries(cols.map((c) => [c, v[c]])));
    return r.recordset[0].Id;
  }
  /** Bulk insert. All rows must have the same keys. */
  async insertMany(table: string, rows: Params[]): Promise<void> {
    if (!rows.length) return;
    const cols = ['TenantId', ...Object.keys(rows[0])], size = Math.min(500, Math.floor(2000 / cols.length));
    for (let i = 0; i < rows.length; i += size) {
      const p: Params = {};
      const values = rows.slice(i, i + size).map((r, n) => `(${cols.map((c) => { if (c === 'TenantId') return '@tid'; p[`${c}_${n}`] = r[c]; return `@${c}_${n}`; })})`);
      await this.raw(`INSERT dbo.${ident(table)} (${cols.map(ident)}) VALUES ${values}`, p);
    }
  }
  /** Updates one row. With `rowVer`, fails with 409 if someone else changed it since it was read. */
  async update(table: string, id: number, patch: Params, rowVer?: string | null): Promise<void> {
    const cols = Object.keys(patch).filter((k) => patch[k] !== undefined);
    if (!cols.length) return;
    const n = await this.exec(`UPDATE dbo.${ident(table)} SET ${cols.map((c) => `${ident(c)} = @${c}`)} WHERE TenantId = @tid AND Id = @__id${rowVer ? ` AND RowVer = CONVERT(BINARY(8), @__rv, 2)` : ''}`,
      { ...Object.fromEntries(cols.map((c) => [c, patch[c]])), __id: id, ...(rowVer ? { __rv: rowVer } : {}) });
    if (!n) {
      if (rowVer && await this.find(table, id)) throw conflict('Someone else changed this record. Reload and try again.', 'STALE_RECORD');
      throw notFound();
    }
  }
  /** Moves a document between statuses only if it is still in an expected status, so two people cannot both act on it. */
  async transition(table: string, id: number, from: string[], to: string, extra: Params = {}, note?: string | null): Promise<string> {
    const p: Params = { __id: id, __to: to, ...extra };
    from.forEach((f, i) => { p[`__f${i}`] = f; });
    const row = (await this.raw(`UPDATE dbo.${ident(table)} SET Status = @__to${Object.keys(extra).map((c) => `, ${ident(c)} = @${c}`).join('')} OUTPUT deleted.Status s WHERE TenantId = @tid AND Id = @__id AND Status IN (${from.map((_, i) => `@__f${i}`)})`, p)).recordset[0];
    if (!row) {
      const cur = await this.find(table, id);
      if (!cur) throw notFound();
      throw conflict(`This record is ${String(cur.status).toLowerCase().replace(/_/g, ' ')}, so this action is not available`, 'INVALID_STATUS', { status: cur.status });
    }
    await this.history(table, id, row.s, to, note);
    return row.s;
  }
  history(entityType: string, entityId: number, from: string | null, to: string, note?: string | null) {
    return this.insert('StatusHistory', { EntityType: entityType, EntityId: entityId, FromStatus: from, ToStatus: to, Note: note ?? null, ActorId: this.ctx.userId, ActorName: this.ctx.userName });
  }
  find<T = Row>(table: string, id: number): Promise<T | undefined> { return this.one<T>(`SELECT * FROM dbo.${ident(table)} WHERE TenantId = @tid AND Id = @id`, { id }); }
  async get<T = Row>(table: string, id: number, what?: string): Promise<T> { const r = await this.find<T>(table, id); if (!r) throw notFound(what); return r; }

  /** Server-side paging with an allow-list of sortable columns. */
  async page<T = Row>(o: { select: string; from: string; where?: (string | number | null | undefined | false)[]; params?: Params; sort: Record<string, string>; defaultSort: string; query: PageQuery; tie?: string }): Promise<Page<T>> {
    const { page, limit, sort, dir } = o.query;
    const where = (o.where ?? []).filter(Boolean).join(' AND ');
    const order = sort && Object.hasOwn(o.sort, sort) ? `${o.sort[sort]} ${dir === 'desc' ? 'DESC' : 'ASC'}` : o.defaultSort;
    const tail = `FROM ${o.from}${where ? ` WHERE ${where}` : ''}`;
    const total = (await this.one<{ n: number }>(`SELECT COUNT_BIG(*) n ${tail}`, o.params))!.n;
    const rows = await this.q<T>(`SELECT ${o.select} ${tail} ORDER BY ${order}${o.tie ? `, ${o.tie}` : ''} OFFSET @__off ROWS FETCH NEXT @__lim ROWS ONLY`, { ...o.params, __off: (page - 1) * limit, __lim: limit });
    return { rows, meta: { page, limit, total } };
  }
  /** SQL condition limiting a store column to the stores this permission covers. Ids are integers from the database. */
  inStores(column: string, perm: Permission): string | null {
    const s = storesFor(this.ctx, perm);
    if (s === null) return null;
    return s.length ? `${column} IN (${s.map((n) => { if (!Number.isSafeInteger(n)) throw new Error('bad store id'); return n; })})` : '1 = 0';
  }
  audit(action: string, entity: string, entityId: number | string | null, o: { before?: unknown; after?: unknown; storeId?: number | null } = {}) {
    const j = (v: unknown) => (v === undefined ? null : JSON.stringify(redact(v)));
    return this.insert('AuditLogs', { StoreId: o.storeId ?? this.ctx.storeId, ActorType: this.ctx.actorType, ActorId: this.ctx.userId, ActorName: this.ctx.userName, Action: action, Entity: entity,
      EntityId: entityId == null ? null : String(entityId), BeforeJson: j(o.before), AfterJson: j(o.after), CorrelationId: this.ctx.correlationId, Ip: this.ctx.ip });
  }
  /** Queues background work atomically with the business change. */
  emit(topic: string, payload: unknown, availableAt?: Date) { return this.insert('OutboxMessages', { Topic: topic, PayloadJson: JSON.stringify(payload), AvailableAt: availableAt }); }
  /** Internal document numbers (PO-000001). Tax invoices use InvoiceSequences instead. */
  async nextNumber(docType: string): Promise<string> {
    await this.exec(`INSERT dbo.DocumentSequences (TenantId, DocType) SELECT @tid, @d WHERE NOT EXISTS (SELECT 1 FROM dbo.DocumentSequences WITH (UPDLOCK, HOLDLOCK) WHERE TenantId = @tid AND DocType = @d)`, { d: docType });
    const r = await this.one<{ n: number }>(`UPDATE dbo.DocumentSequences SET NextNo += 1 OUTPUT deleted.NextNo n WHERE TenantId = @tid AND DocType = @d`, { d: docType });
    return `${docType}-${String(r!.n).padStart(6, '0')}`;
  }
}

const RETRYABLE = new Set([1205, 3960]);
export class RetrySignal extends Error {}

let running = 0;
/** Resolves when no transaction is open, so the pools can close without cutting one off. */
export const idle = async () => { while (running) await new Promise((r) => setTimeout(r, 50)); };
async function run<T>(pool: Promise<sql.ConnectionPool>, ctx: Ctx, fn: (db: Uow) => Promise<T>): Promise<T> {
  running++; try { return await attempt(pool, ctx, fn); } finally { running--; }
}
async function attempt<T>(pool: Promise<sql.ConnectionPool>, ctx: Ctx, fn: (db: Uow) => Promise<T>): Promise<T> {
  for (let round = 1; ; round++) {
    const tx = new sql.Transaction(await pool);
    let aborted = false;
    tx.on('rollback', (a: boolean) => { aborted = aborted || a; });
    await tx.begin();
    try {
      // The driver does not reset pooled sessions, so the context is always overwritten first and cleared last.
      await new sql.Request(tx).input('t', sql.BigInt, ctx.tenantId).query(`SET XACT_ABORT ON; EXEC sys.sp_set_session_context N'TenantId', @t`);
      const db = new Uow(tx, ctx);
      const out = await fn(db);
      await new sql.Request(tx).query(`EXEC sys.sp_set_session_context N'TenantId', NULL`);
      await tx.commit();
      for (const f of db.afterCommit) f();
      return out;
    } catch (e: any) {
      if (!aborted) await tx.rollback().catch(() => {});
      // A deadlock victim was rolled back completely, so repeating the whole unit is safe.
      if ((RETRYABLE.has(e?.number) || e instanceof RetrySignal) && round < 5) { await new Promise((r) => setTimeout(r, 15 * round + Math.random() * 40)); continue; }
      throw translateDbError(e);
    }
  }
}
export const withTenant = <T>(ctx: Ctx, fn: (db: Uow) => Promise<T>) => run(appPool.get(), ctx, fn);
/** Cross-tenant access for sign-in lookup, job dispatch and the super-admin console only. */
export const withPlatform = <T>(ctx: Ctx, fn: (db: Uow) => Promise<T>) => run(platformPool.get(), ctx, fn);
