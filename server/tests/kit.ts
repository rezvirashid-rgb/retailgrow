import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll } from 'vitest';
import { createApp } from '../src/app';
import { closePools } from '../src/config/db';
import { platformCtx } from '../src/middleware/auth';
import { provision, type ProvisionInput } from '../src/modules/platform/platform.service';
import { systemCtx } from '../src/shared/context';
import { withTenant, type Uow } from '../src/shared/uow';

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
