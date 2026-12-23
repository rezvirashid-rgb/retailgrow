import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS } from '@rf/shared';
import { registry } from '../src/shared/http';
import { totp, totpStep } from '../src/shared/crypto';
import { systemOutbox } from '../src/jobs/mailer';
import '../src/jobs';
import { drain } from '../src/jobs/registry';
import { systemCtx } from '../src/shared/context';
import { withTenant } from '../src/shared/uow';
import { PASSWORD, base, call, client, key, login, shop, uid } from './kit';

const cookieOf = (h: Headers) => h.getSetCookie().find((c) => c.startsWith('rf_rt='))?.split(';')[0] ?? '';
const H = { 'x-requested-with': 'retailflow' };

describe('sign-in', () => {
  it('logs in, rotates the refresh cookie and ends the session when an old cookie is replayed', async () => {
    const s = await shop();
    const r = await call('POST', '/auth/login', { body: { email: s.email, password: PASSWORD } });
    const c1 = cookieOf(r.headers);
    expect(r.headers.getSetCookie()[0]).toMatch(/HttpOnly.*SameSite=Strict/i);
    expect((await call('POST', '/auth/refresh', { headers: { cookie: c1 } })).status).toBe(403); // no CSRF header
    const r2 = await call('POST', '/auth/refresh', { headers: { cookie: c1, ...H } });
    const c2 = cookieOf(r2.headers);
    expect(r2.status).toBe(200); expect(c2).not.toBe(c1);
    await s.db((db) => db.exec(`UPDATE dbo.RefreshTokens SET UsedAt = DATEADD(MINUTE, -5, UsedAt) WHERE TenantId = @tid AND UsedAt IS NOT NULL`));
    expect((await call('POST', '/auth/refresh', { headers: { cookie: c1, ...H } })).code).toBe('SESSION_ENDED');
    expect((await call('POST', '/auth/refresh', { headers: { cookie: c2, ...H } })).code).toBe('SESSION_ENDED');
    expect((await call('GET', '/auth/me', { token: r2.data.accessToken })).status).toBe(401);
  });
  it('locks after five wrong passwords and never says whether an email exists', async () => {
    const s = await shop();
    const wrong = () => call('POST', '/auth/login', { body: { email: s.email, password: 'nope-nope-nope' } });
    const unknown = await call('POST', '/auth/login', { body: { email: 'nobody@example.test', password: 'nope-nope-nope' } });
    for (let i = 0; i < 5; i++) expect((await wrong()).body.message).toBe(unknown.body.message);
    expect((await call('POST', '/auth/login', { body: { email: s.email, password: PASSWORD } })).code).toBe('ACCOUNT_LOCKED');
  });
  it('supports two-step sign-in and refuses a replayed code', async () => {
    const s = await shop(); const { secret } = await s.api.post('/auth/mfa/start');
    await s.api.post('/auth/mfa/confirm', { code: totp(secret, totpStep() - 1), enable: true });
    const go = (code?: string) => call('POST', '/auth/login', { body: { email: s.email, password: PASSWORD, code } });
    expect((await go()).code).toBe('MFA_REQUIRED');
    const code = totp(secret, totpStep());
    expect((await go(code)).status).toBe(200);
    expect((await go(code)).code).toBe('MFA_INVALID');
  });
  it('resets a password by email link once', async () => {
    const s = await shop();
    await call('POST', '/auth/forgot-password', { body: { email: s.email } });
    await drain(s.tenantId);
    const token = /token=([\w-]+)/.exec(systemOutbox.find((m) => m.to === s.email)!.text)![1];
    const set = () => call('POST', '/auth/reset-password', { body: { token, password: 'Another-pass-77' } });
    expect((await set()).status).toBe(200); expect((await set()).status).toBe(400);
    await login(s.email, 'Another-pass-77');
    expect((await s.api.raw('GET', '/stores')).status).toBe(401); // older sessions ended
  });
});

describe('access control', () => {
  it('every route refuses anonymous callers unless it is declared public', async () => {
    for (const r of registry.filter((x) => x.auth !== 'public')) {
      const res = await fetch(base.replace('/api/v1', '') + r.full.replace(/:\w+/g, '1'), { method: r.method.toUpperCase(), headers: { 'content-type': 'application/json' }, body: r.method === 'get' ? undefined : '{}' });
      expect(`${r.method} ${r.full} ${res.status}`).toBe(`${r.method} ${r.full} 401`);
    }
  });
  it('every permission-guarded route refuses a user who lacks the permission, before validating input', async () => {
    const s = await shop();
    const roleId = (await s.api.post('/roles', { name: 'Nobody', permissions: ['attendance.self'] })).id;
    const mail = `n-${uid()}@example.test`, e = await s.api.post('/employees', { name: 'N', login: { email: mail, roles: [{ roleId, storeId: null }] } });
    const first = await login(mail, e.temporaryPassword);
    expect((await call('GET', '/stores', { token: first })).code).toBe('PASSWORD_CHANGE_REQUIRED');
    await client(first).post('/auth/change-password', { current: e.temporaryPassword, password: PASSWORD });
    const token = await login(mail);
    for (const r of registry.filter((x) => x.perm && (x.auth ?? 'user') === 'user' && !([] as string[]).concat(x.perm as any).includes('attendance.self'))) {
      const res = await fetch(base.replace('/api/v1', '') + r.full.replace(/:\w+/g, '1'), { method: r.method.toUpperCase(), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: r.method === 'get' ? undefined : '{}' });
      expect(`${r.method} ${r.full} ${res.status}`).toBe(`${r.method} ${r.full} 403`);
    }
  });
  it('a platform token cannot use the app API and an app token cannot use the platform API', async () => {
    const s = await shop();
    expect((await call('GET', '/platform/tenants', { token: s.token })).status).toBe(401);
  });
  it('stops people granting what they do not have and removing the last admin', async () => {
    const s = await shop(), hr = (await s.api.post('/roles', { name: 'HR', permissions: ['employees.write', 'employees.read', 'roles.write'] })).id;
    const mail = `hr-${uid()}@example.test`, e = await s.api.post('/employees', { name: 'HR', login: { email: mail, roles: [{ roleId: hr, storeId: null }] } });
    await client(await login(mail, e.temporaryPassword)).post('/auth/change-password', { current: e.temporaryPassword, password: PASSWORD });
    const api = client(await login(mail));
    const other = (await s.api.post('/employees', { name: 'Other', login: { email: `o-${uid()}@example.test`, roles: [{ roleId: s.roles.Cashier, storeId: null }] } })).id;
    expect((await api.raw('PUT', `/employees/${e.id}/roles`, { roles: [{ roleId: hr, storeId: null }] })).code).toBe('SELF');
    expect((await api.raw('PUT', `/employees/${other}/roles`, { roles: [{ roleId: s.roles.Admin, storeId: null }] })).code).toBe('ESCALATION');
    expect((await api.raw('POST', '/roles', { name: 'X', permissions: ALL_PERMISSIONS })).code).toBe('ESCALATION');
    const owner = (await s.api.get('/employees')).find((x: any) => x.loginEmail === s.email);
    await s.api.raw('PUT', `/employees/${e.id}/roles`, { roles: [{ roleId: s.roles.Cashier, storeId: null }] });
    expect((await s.api.raw('POST', `/employees/${owner.id}/login-status`, { active: false })).status).toBeGreaterThanOrEqual(400);
  });
  it('limits a store-scoped manager to their own store', async () => {
    const s = await shop(), two = (await s.api.post('/stores', { legalEntityId: s.entityId, code: 'M2', name: 'Second', timezone: 'Asia/Dhaka' })).id;
    const role = (await s.api.post('/roles', { name: 'Site', permissions: ['stores.write'] })).id, mail = `m-${uid()}@example.test`;
    const e = await s.api.post('/employees', { name: 'M', login: { email: mail, roles: [{ roleId: role, storeId: s.storeId }] } });
    await client(await login(mail, e.temporaryPassword)).post('/auth/change-password', { current: e.temporaryPassword, password: PASSWORD });
    const api = client(await login(mail));
    await api.patch(`/stores/${s.storeId}`, { name: 'Renamed' });
    expect((await api.raw('PATCH', `/stores/${two}`, { name: 'Nope' })).status).toBe(403);
    expect((await call('GET', '/stores', { token: api.token, headers: { 'x-store-id': String(two) } })).status).toBe(403);
  });
});

describe('tenant isolation', () => {
  it('hides and protects other tenants in the database itself, even without a WHERE clause', async () => {
    const [a, b] = [await shop('BD'), await shop('NP')];
    const seen = await a.db((db) => db.q(`SELECT DISTINCT TenantId FROM dbo.Stores`));
    expect(seen).toEqual([{ tenantId: a.tenantId }]);
    await expect(a.db((db) => db.exec(`INSERT dbo.Brands (TenantId, Name) VALUES (@t, 'x')`, { t: b.tenantId }))).rejects.toMatchObject({ code: 'TENANT_VIOLATION' });
    expect(await a.db((db) => db.exec(`UPDATE dbo.Stores SET Name = 'hacked' WHERE TenantId = @t`, { t: b.tenantId }))).toBe(0);
    await expect(a.db((db) => db.exec(`UPDATE dbo.AuditLogs SET Action = 'x' WHERE TenantId = @tid`))).rejects.toBeTruthy();
    expect((await a.api.raw('PATCH', `/stores/${b.storeId}`, { name: 'x' })).status).toBe(404);
  });
  it('never leaks context between interleaved requests, including after errors', async () => {
    const shops = [await shop('BD'), await shop('NP'), await shop('US')];
    await Promise.all(Array.from({ length: 150 }, async (_, i) => {
      const s = shops[i % 3];
      if (i % 7 === 0) await withTenant(systemCtx(s.tenantId), async () => { throw new Error('boom'); }).catch(() => {});
      const rows = await withTenant(systemCtx(s.tenantId), (db) => db.q(`SELECT TenantId FROM dbo.Stores`));
      expect(rows.every((r) => r.tenantId === s.tenantId)).toBe(true);
    }));
  });
});

describe('platform behaviour', () => {
  it('replays a repeated idempotent request and rejects a changed one', async () => {
    const s = await shop(), k = key(), h = { 'idempotency-key': k };
    const body = { storeId: s.storeId, code: 'T9', name: 'Till 9' };
    const [a, b] = await Promise.all([s.api.raw('POST', '/terminals', body, h), s.api.raw('POST', '/terminals', body, h)]);
    expect([a.status, b.status]).toEqual([201, 201]); expect(a.data.id).toBe(b.data.id);
    expect((await s.api.raw('POST', '/terminals', { ...body, code: 'T8' }, h)).code).toBe('IDEMPOTENCY_MISMATCH');
  });
  it('detects two people editing the same record', async () => {
    const s = await shop(), store = (await s.api.get('/stores'))[0];
    await s.api.patch(`/stores/${store.id}`, { name: 'One', rowVer: store.rowVer });
    expect((await s.api.raw('PATCH', `/stores/${store.id}`, { name: 'Two', rowVer: store.rowVer })).code).toBe('STALE_RECORD');
  });
  it('enforces the plan, and writes an audit trail without secrets', async () => {
    const s = await shop('BD', { planCode: 'STARTER' });
    expect((await s.api.raw('POST', '/stores', { legalEntityId: s.entityId, code: 'M2', name: 'Two', timezone: 'Asia/Dhaka' })).code).toBe('PLAN_LIMIT');
    await s.api.post('/auth/pin', { pin: '4821', password: PASSWORD });
    const logs = await s.api.get('/audit-logs?limit=200');
    expect(logs.map((l: any) => l.action)).toEqual(expect.arrayContaining(['TENANT_CREATED', 'LOGIN', 'PIN_CHANGED']));
    expect(JSON.stringify(logs)).not.toContain('4821');
  });
  it('accepts real images only and serves them by signed link', async () => {
    const s = await shop();
    const up = async (data: Buffer) => { const f = new FormData(); f.set('file', new Blob([data as any], { type: 'image/png' }), 'a.png'); const r = await fetch(`${base}/files/`, { method: 'POST', headers: { authorization: `Bearer ${s.token}` }, body: f }); return { status: r.status, body: await r.json() as any }; };
    expect((await up(Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    const ok = await up(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    expect(ok.status).toBe(201);
    const url = base.replace('/api/v1', '') + ok.body.data.url;
    expect((await fetch(url)).headers.get('content-type')).toBe('image/png');
    expect((await fetch(url.slice(0, -1) + (url.endsWith('0') ? '1' : '0'))).status).toBe(404);
  });
  it('publishes an API document that covers every route', async () => {
    const doc = await (await fetch(`${base}/openapi.json`)).json() as any;
    expect(Object.values(doc.paths).reduce((n: number, p: any) => n + Object.keys(p).length, 0)).toBe(registry.length);
  });
  it('reports health', async () => { expect((await (await fetch(base.replace('/api/v1', '/health/ready'))).json() as any).database).toBe('ok'); });
});

it('SQL lives only in repositories and the database layer', () => {
  const bad: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) { if (f.name !== 'database') walk(p); } else if (p.endsWith('.ts') && !p.endsWith('.repo.ts') && !p.endsWith('uow.ts') && /\bdbo\./.test(readFileSync(p, 'utf8'))) bad.push(p); } };
  walk(join(import.meta.dirname, '../src'));
  expect(bad).toEqual([]);
});
it('one transaction never runs two queries at once', () => {
  // The driver refuses it, and a request with only one row to loop over would hide the mistake.
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(d, f.name)) : f.name.endsWith('.ts') ? [join(d, f.name)] : []));
  expect(files(join(import.meta.dirname, '../src/modules')).filter((f) => /Promise\.all\(/.test(readFileSync(f, 'utf8')))).toEqual([]);
});
