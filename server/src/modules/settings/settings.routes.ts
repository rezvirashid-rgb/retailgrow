import { z } from 'zod';
import { ALL_PERMISSIONS, PERMISSIONS } from '@rf/shared';
import { requirePerm } from '../../shared/context';
import { rule } from '../../shared/errors';
import { amount, day, defineRoutes, id, optText, rowVer, text } from '../../shared/http';
import * as countries from '../countries/countries.repo';
import { sequences } from '../countries/sequences.repo';
import * as employees from './employees.service';
import * as employeesRepo from './employees.repo';
import * as repo from './settings.repo';
import { tenantSettings } from './settings.schema';
import * as svc from './settings.service';

export const { router, route } = defineRoutes('');
const zone = z.string().refine((v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }, 'Unknown time zone');
const contact = { taxRegNo: optText(40), taxRegion: optText(60), address: optText(400), phone: optText(30), email: optText(200) };

route({ method: 'get', path: '/settings', tag: 'Settings', summary: 'Business settings and plan usage', auth: 'self', handler: async ({ db }) => { const t = await repo.tenant(db); return { name: t.name, code: t.code, settings: await svc.getSettings(db), plan: await repo.usage(db) }; } });
route({ method: 'put', path: '/settings', tag: 'Settings', summary: 'Save business settings', perm: 'settings.write', body: z.object({ name: text(160), settings: tenantSettings }), handler: ({ db, body }) => svc.saveSettings(db, body.name, body.settings) });
route({ method: 'get', path: '/countries', tag: 'Settings', summary: 'Countries available for new legal entities', auth: 'self', handler: async ({ db }) => (await countries.list(db)).filter((c) => c.status === 'ACTIVE') });

route({ method: 'get', path: '/legal-entities', tag: 'Stores', summary: 'Legal entities', auth: 'self', handler: ({ db }) => repo.entities(db) });
route({ method: 'post', path: '/legal-entities', tag: 'Stores', summary: 'Add a legal entity in any active country', perm: 'stores.write', status: 201, body: z.object({ code: z.string().regex(/^[A-Z0-9]{2,10}$/, 'Use 2 to 10 capital letters or digits'), name: text(160), countryCode: z.string().regex(/^[A-Z]{2}$/), ...contact }), handler: async ({ db, body }) => ({ id: await svc.createEntity(db, body) }) });
route({ method: 'patch', path: '/legal-entities/:id', tag: 'Stores', summary: 'Edit a legal entity or adopt the newest country rules', perm: 'stores.write', body: z.object({ name: text(160).optional(), ...contact, adoptLatestPack: z.boolean().optional(), rowVer,
  settings: z.object({ fiscalYear: z.object({ startMonth: z.number().int().min(1).max(12), startDay: z.number().int().min(1).max(28) }).optional(), cashRoundingIncrement: amount.optional() }).optional() }).partial(), handler: ({ db, body, params }) => svc.updateEntity(db, params.id, body as any) });

const storeBody = z.object({ legalEntityId: id, code: z.string().regex(/^[A-Z0-9]{1,4}$/, 'Use 1 to 4 capital letters or digits; it appears in invoice numbers'), name: text(160), address: optText(400), phone: optText(30), timezone: zone, taxRegion: optText(60), jurisdictions: z.array(z.string().max(60)).max(20).optional(),
  hours: z.record(z.string(), z.object({ open: z.string(), close: z.string() }).nullable()).optional() });
route({ method: 'get', path: '/stores', tag: 'Stores', summary: 'Stores', auth: 'self', handler: ({ db }) => repo.stores(db) });
route({ method: 'post', path: '/stores', tag: 'Stores', summary: 'Add a store with a stockroom and a till', perm: 'stores.write', status: 201, body: storeBody, handler: async ({ db, body }) => ({ id: await svc.createStore(db, body) }) });
route({ method: 'patch', path: '/stores/:id', tag: 'Stores', summary: 'Edit a store', perm: 'stores.write', body: storeBody.omit({ legalEntityId: true, code: true }).partial().extend({ defaultWarehouseId: id.optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), rowVer }), handler: ({ db, body, params }) => { requirePerm(db.ctx, 'stores.write', params.id); return svc.updateStore(db, params.id, body); } });
route({ method: 'get', path: '/terminals', tag: 'Stores', summary: 'Tills', auth: 'self', query: z.object({ storeId: id.optional() }), handler: ({ db, query }) => repo.terminals(db, query.storeId) });
route({ method: 'post', path: '/terminals', tag: 'Stores', summary: 'Add a till', perm: 'stores.write', status: 201, body: z.object({ storeId: id, code: z.string().regex(/^[A-Z0-9]{1,3}$/, 'Use 1 to 3 capital letters or digits'), name: text(80) }), handler: async ({ db, body }) => { requirePerm(db.ctx, 'stores.write', body.storeId); return { id: await db.insert('Terminals', { StoreId: body.storeId, Code: body.code, Name: body.name }) }; } });
route({ method: 'patch', path: '/terminals/:id', tag: 'Stores', summary: 'Edit a till', perm: 'stores.write', body: z.object({ name: text(80).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), releaseDevice: z.boolean().optional() }), handler: async ({ db, body, params }) => {
  const t = await db.get('Terminals', params.id, 'Till'); requirePerm(db.ctx, 'stores.write', t.storeId);
  await db.update('Terminals', t.id, { Name: body.name, Status: body.status, DeviceId: body.releaseDevice ? null : undefined }); await db.audit('UPDATE', 'Terminals', t.id, { before: t, after: body, storeId: t.storeId }); } });
route({ method: 'get', path: '/number-series', tag: 'Settings', summary: 'Tax document number series', perm: ['settings.write', 'finance.read'], handler: ({ db }) => sequences(db) });

const country = z.string().regex(/^[A-Z]{2}$/);
route({ method: 'get', path: '/tax/codes', tag: 'Tax', summary: 'Tax codes', auth: 'self', query: z.object({ country: country.optional() }), handler: ({ db, query }) => countries.taxCodes(db, query.country) });
route({ method: 'post', path: '/tax/codes', tag: 'Tax', summary: 'Add a tax code', perm: 'tax.write', status: 201, body: z.object({ countryCode: country, code: z.string().regex(/^[A-Z0-9_-]{2,30}$/), name: text(80), taxable: z.boolean().default(true) }), handler: async ({ db, body }) => { const i = await db.insert('TaxCodes', { CountryCode: body.countryCode, Code: body.code, Name: body.name, Taxable: body.taxable }); await db.audit('CREATE', 'TaxCodes', i, { after: body }); return { id: i }; } });
route({ method: 'get', path: '/tax/rates', tag: 'Tax', summary: 'Tax rates', auth: 'self', query: z.object({ country: country.optional() }), handler: ({ db, query }) => countries.taxRates(db, query.country) });
const rate = z.object({ countryCode: country, taxCode: z.string().min(1).max(30), component: text(30), label: text(60), rate: z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d{1,3}(\.\d{1,4})?$/.test(v), 'Enter a percentage'), scope: z.enum(['ALL', 'INTRA', 'INTER']).default('ALL'), jurisdiction: optText(60), sequence: z.coerce.number().int().min(1).max(20).default(1), compound: z.coerce.boolean().default(false), priceAbove: amount.nullish(), priceUpTo: amount.nullish(), effectiveFrom: day });
/** A new rate ends the one it replaces the day before it starts; past invoices keep the rate they were issued with. */
const addRate = async (db: any, b: z.infer<typeof rate>) => {
  if (b.taxCode !== '*' && !(await countries.taxCodes(db, b.countryCode)).some((c) => c.code === b.taxCode)) throw rule('UNKNOWN_TAX_CODE', `Tax code ${b.taxCode} does not exist in ${b.countryCode}`);
  await countries.closeRates(db, { country: b.countryCode, taxCode: b.taxCode, component: b.component, jurisdiction: b.jurisdiction ?? null, scope: b.scope, priceAbove: b.priceAbove, priceUpTo: b.priceUpTo, from: b.effectiveFrom });
  const i = await db.insert('TaxRates', { CountryCode: b.countryCode, TaxCode: b.taxCode, Component: b.component, Label: b.label, Rate: b.rate, Scope: b.scope, Jurisdiction: b.jurisdiction, Sequence: b.sequence, Compound: b.compound, PriceAbove: b.priceAbove, PriceUpTo: b.priceUpTo, EffectiveFrom: b.effectiveFrom });
  await db.audit('CREATE', 'TaxRates', i, { after: b }); return i as number;
};
route({ method: 'post', path: '/tax/rates', tag: 'Tax', summary: 'Add a rate from a date', perm: 'tax.write', status: 201, body: rate, handler: async ({ db, body }) => ({ id: await addRate(db, body) }) });
route({ method: 'post', path: '/tax/rates/import', tag: 'Tax', summary: 'Import many rates at once', perm: 'tax.write', body: z.object({ rates: z.array(rate).min(1).max(5000) }), handler: async ({ db, body }) => { for (const r of body.rates) await addRate(db, r); return { imported: body.rates.length }; } });

route({ method: 'get', path: '/permissions', tag: 'Roles', summary: 'Permission catalogue', auth: 'self', handler: async () => PERMISSIONS });
route({ method: 'get', path: '/roles', tag: 'Roles', summary: 'Roles', perm: ['roles.write', 'employees.write', 'employees.read'], handler: async ({ db }) => (await repo.roles(db)).map((r) => ({ ...r, permissions: r.permissions?.split(',') ?? [] })) });
const role = z.object({ name: text(60), description: optText(300), permissions: z.array(z.enum(ALL_PERMISSIONS as [any, ...any[]])).min(1, 'Choose at least one permission') });
route({ method: 'post', path: '/roles', tag: 'Roles', summary: 'Add a role', perm: 'roles.write', status: 201, body: role, handler: ({ db, body }) => svc.saveRole(db, null, body) });
route({ method: 'put', path: '/roles/:id', tag: 'Roles', summary: 'Edit a role', perm: 'roles.write', body: role, handler: ({ db, body, params }) => svc.saveRole(db, params.id, body) });
route({ method: 'delete', path: '/roles/:id', tag: 'Roles', summary: 'Delete an unused role', perm: 'roles.write', handler: ({ db, params }) => svc.removeRole(db, params.id) });

const assignment = z.array(z.object({ roleId: id, storeId: id.nullable() })).min(1, 'Choose at least one role').max(50);
const login = z.object({ email: z.string().trim().toLowerCase().email().max(200), roles: assignment });
const person = z.object({ name: text(120), phone: optText(30), email: optText(200), designation: optText(80), storeId: id.nullish(), joinDate: day.nullish() });
route({ method: 'get', path: '/employees', tag: 'Employees', summary: 'Employees', perm: 'employees.read', list: true, query: z.object({ status: z.enum(['ACTIVE', 'INACTIVE']).optional(), storeId: id.optional() }), handler: ({ db, query }) => employeesRepo.list(db, query) });
route({ method: 'post', path: '/employees', tag: 'Employees', summary: 'Add an employee, optionally with a login', perm: 'employees.write', status: 201, body: person.extend({ login: login.nullish() }), handler: ({ db, body: { login: l, ...e } }) => employees.create(db, e, l) });
route({ method: 'get', path: '/employees/:id', tag: 'Employees', summary: 'One employee', perm: 'employees.read', handler: ({ db, params }) => employees.detail(db, params.id) });
route({ method: 'patch', path: '/employees/:id', tag: 'Employees', summary: 'Edit an employee', perm: 'employees.write', body: person.partial().extend({ leaveDate: day.nullish(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), rowVer }), handler: ({ db, params, body }) => employees.update(db, params.id, body) });
const own = async (db: any, employeeId: number) => { const e = await db.get('Employees', employeeId, 'Employee'); requirePerm(db.ctx, 'employees.write', e.storeId); };
route({ method: 'post', path: '/employees/:id/login', tag: 'Employees', summary: 'Give an employee a login', perm: 'employees.write', status: 201, body: login, handler: async ({ db, params, body }) => { await own(db, params.id); return employees.grantLogin(db, params.id, body); } });
route({ method: 'post', path: '/employees/:id/reset-password', tag: 'Employees', summary: 'Issue a one-time password', perm: 'employees.write', handler: async ({ db, params }) => { await own(db, params.id); return employees.resetLogin(db, params.id); } });
route({ method: 'post', path: '/employees/:id/login-status', tag: 'Employees', summary: 'Enable or disable a login', perm: 'employees.write', body: z.object({ active: z.boolean() }), handler: async ({ db, params, body }) => { await own(db, params.id); return employees.setLoginStatus(db, params.id, body.active); } });
route({ method: 'put', path: '/employees/:id/roles', tag: 'Employees', summary: 'Change roles and store access', perm: 'employees.write', body: z.object({ roles: assignment }), handler: async ({ db, params, body }) => { await own(db, params.id); return employees.setLoginRoles(db, params.id, body.roles); } });
route({ method: 'get', path: '/attendance', tag: 'Employees', summary: 'Attendance', perm: 'employees.read', list: true, query: z.object({ employeeId: id.optional(), from: day.optional(), to: day.optional() }), handler: ({ db, query }) => employeesRepo.attendance(db, query) });
route({ method: 'get', path: '/attendance/me', tag: 'Employees', summary: 'Am I clocked in?', perm: 'attendance.self', handler: ({ db }) => employees.clockStatus(db) });
route({ method: 'post', path: '/attendance/clock', tag: 'Employees', summary: 'Clock in or out', perm: 'attendance.self', body: z.object({ direction: z.enum(['in', 'out']) }), handler: ({ db, body, ctx }) => employees.clock(db, body.direction, ctx.storeId) });

route({ method: 'get', path: '/audit-logs', tag: 'Audit', summary: 'Audit log', perm: 'audit.read', list: true, query: z.object({ entity: z.string().max(40).optional(), entityId: z.string().max(60).optional(), actorId: id.optional(), action: z.string().max(60).optional(), from: day.optional(), to: day.optional() }), handler: ({ db, query }) => repo.audit(db, query) });
