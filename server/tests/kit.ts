import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll } from 'vitest';
import { createApp } from '../src/app';
import { closePools } from '../src/config/db';
import { platformCtx } from '../src/middleware/auth';
import { provision, type ProvisionInput } from '../src/modules/platform/platform.service';
import { systemCtx } from '../src/shared/context';
import { withPlatform, withTenant, type Uow } from '../src/shared/uow';
import { hashPassword } from '../src/shared/crypto';
import { upsertAdmin } from '../src/modules/platform/platform.repo';

let server: Server; export let base = '';
beforeAll(async () => { server = createApp().listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${(server.address() as any).port}/api/v1`; });
afterAll(async () => { await new Promise((r) => server.close(r)); await closePools(); });

export const PASSWORD = 'Correct-horse-9';
export const uid = () => randomUUID().replace(/-/g, '').slice(0, 8);
export const key = () => randomUUID();
export interface Res { status: number; body: any; data: any; code: string | null; headers: Headers }
export async function call(method: string, path: string, o: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: boolean } = {}): Promise<Res> {
  const r = await fetch(base + path, { method, headers: { ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...o.headers }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await r.text(); let body: any = text; try { body = JSON.parse(text); } catch { /* csv or file */ }
  return { status: r.status, body, data: body?.data, code: body?.error?.code ?? null, headers: r.headers };
}
/** A signed-in client. Calls throw on an unexpected status, so tests read as a list of steps. */
export function client(token: string, headers: Record<string, string> = {}) {
  const go = async (m: string, p: string, body?: unknown, h: Record<string, string> = {}) => { const r = await call(m, p, { token, body, headers: { ...headers, ...h } }); if (r.status >= 400) throw Object.assign(new Error(`${m} ${p} → ${r.status} ${r.code} ${r.body?.message} ${JSON.stringify(r.body?.error?.details ?? '')}`), { status: r.status, code: r.code, details: r.body?.error?.details }); return r.data; };
  return { token, headers, get: (p: string) => go('GET', p), post: (p: string, b: unknown = {}, h?: Record<string, string>) => go('POST', p, b, h), patch: (p: string, b: unknown) => go('PATCH', p, b), put: (p: string, b: unknown) => go('PUT', p, b), del: (p: string) => go('DELETE', p),
    raw: (m: string, p: string, body?: unknown, h: Record<string, string> = {}) => call(m, p, { token, body, headers: { ...headers, ...h } }) };
}
export type Client = ReturnType<typeof client>;
export async function login(email: string, password = PASSWORD) { const r = await call('POST', '/auth/login', { body: { email, password } }); if (r.status !== 200) throw new Error(`login failed ${r.code}`); return r.data.accessToken as string; }
const SHOPS: Record<string, { taxRegNo: string; tz: string; jurisdictions?: string[] }> = { BD: { taxRegNo: '000123456-0101', tz: 'Asia/Dhaka' }, NP: { taxRegNo: '301234567', tz: 'Asia/Kathmandu' }, US: { taxRegNo: 'NY-1234567', tz: 'America/New_York', jurisdictions: ['NY', 'NY-NYC', 'NY-MCTD'] } };
export async function shop(country = 'BD', over: Partial<ProvisionInput> = {}) {
  const id = uid(), email = `owner-${id}@example.test`, s = SHOPS[country];
  const t = await provision(platformCtx(null, 'Test', 'test-setup', null), { code: `t-${id}`, name: `Shop ${id}`, planCode: 'ENTERPRISE', admin: { name: 'Owner', email, password: PASSWORD },
    entity: { code: 'MAIN', name: `Shop ${country} Ltd`, countryCode: country, taxRegNo: s?.taxRegNo, address: '1 Main Road' }, store: { code: 'M1', name: 'Main store', timezone: s?.tz, jurisdictions: s?.jurisdictions, address: '1 Main Road' }, ...over });
  const token = await login(email);
  const api = client(token, { 'x-store-id': String(t.storeId) });
  const store = (await api.get('/stores')).find((x: any) => x.id === t.storeId), terminal = (await api.get('/terminals'))[0];
  const ctx = systemCtx(t.tenantId);
  return { ...t, email, token, api, warehouseId: store.defaultWarehouseId as number, terminalId: terminal.id as number, ctx, db: <T>(fn: (db: Uow) => Promise<T>) => withTenant(ctx, fn),
    /** Adds a person with one role and returns their signed-in client. */
    staff: async (role: string, storeId: number | null = t.storeId) => {
      const mail = `staff-${uid()}@example.test`;
      const e = await api.post('/employees', { name: `${role} person`, storeId: t.storeId, login: { email: mail, roles: [{ roleId: t.roles[role], storeId }] } });
      const first = await login(mail, e.temporaryPassword);
      await client(first).post('/auth/change-password', { current: e.temporaryPassword, password: PASSWORD });
      return Object.assign(client(await login(mail), { 'x-store-id': String(storeId ?? t.storeId) }), { employeeId: e.id as number, email: mail });
    } };
}
export type Shop = Awaited<ReturnType<typeof shop>>;
/** Adds a product and, optionally, opening stock. Returns the first variant id. */
export async function product(s: Shop, o: { title?: string; price?: string; cost?: string; stock?: string; taxCode?: string; country?: string; variants?: any[]; trackStock?: boolean } = {}) {
  const cats = await s.api.get('/categories'), categoryId = cats[0]?.id ?? (await s.api.post('/categories', { name: 'General' })).id, sku = `S-${uid()}`;
  const p = await s.api.post('/products', { title: o.title ?? `Item ${sku}`, categoryId, trackStock: o.trackStock, taxCodes: o.taxCode ? [{ countryCode: o.country ?? 'BD', taxCode: o.taxCode }] : undefined, allowLowMargin: true, variants: o.variants ?? [{ sku, barcode: `B${sku}`, price: o.price ?? '100' }] });
  const full = await s.api.get(`/products/${p.id}`), variantId = full.variants[0].id as number;
  if (Number(o.stock)) await s.api.post('/stock/adjustments', { warehouseId: s.warehouseId, type: 'OPENING', note: 'Opening', lines: full.variants.map((v: any) => ({ variantId: v.id, quantity: o.stock, unitCost: o.cost ?? '50' })) });
  return { productId: p.id as number, categoryId: categoryId as number, variantId, variants: full.variants as any[], sku: full.variants[0].sku as string, barcode: full.variants[0].barcode as string };
}
/** Balances match the ledger, inventory in the books matches stock value, and every journal balances. */
export async function healthy(s: Shop) {
  const r = await s.api.get('/stock/reconcile');
  if (!r.ok) throw new Error(`stock does not reconcile: ${JSON.stringify(r)}`);
  const bad = await s.db((db) => db.q(`SELECT EntryId FROM dbo.JournalLines WHERE TenantId = @tid GROUP BY EntryId HAVING SUM(Debit) <> SUM(Credit)`));
  if (bad.length) throw new Error('unbalanced journal');
}
/** Net debit balance of a system account. */
export const account = (s: Shop, key: string, entityId = s.entityId) => s.db(async (db) => Number((await db.one(`SELECT ISNULL(SUM(l.Debit - l.Credit), 0) v FROM dbo.JournalLines l JOIN dbo.Accounts a ON a.TenantId = l.TenantId AND a.Id = l.AccountId WHERE l.TenantId = @tid AND a.SystemKey = @k AND a.LegalEntityId = @e`, { k: key, e: entityId }))!.v));
export const onHand = (s: Shop, variantId: number, bucket = 'OnHand', warehouseId = s.warehouseId) => s.db(async (db) => Number((await db.one(`SELECT ${bucket} v FROM dbo.StockBalances WHERE TenantId = @tid AND WarehouseId = @w AND VariantId = @v`, { w: warehouseId, v: variantId }))?.v ?? 0));
/** A super-admin client. */
export async function platformClient() {
  const email = `root-${uid()}@example.test`;
  await withPlatform(platformCtx(null, 'Test', 'test-setup', null), async (db) => upsertAdmin(db, email, 'Root', await hashPassword(PASSWORD)));
  const r = await call('POST', '/platform/login', { body: { email, password: PASSWORD } });
  return client(r.data.accessToken);
}
