import { DEFAULT_ROLES, type CountryPack, type Permission } from '@rf/shared';
import { conflict, notFound, rule } from '../../shared/errors';
import type { Uow } from '../../shared/uow';
import * as countries from '../countries/countries.repo';
import { categories } from '../finance/finance.repo';
import { seedAccounts } from '../finance/posting.service';
import { forgetPrincipals } from '../auth/auth.service';
import * as repo from './settings.repo';
import { tenantSettings, type TenantSettings } from './settings.schema';

export const getSettings = async (db: Uow): Promise<TenantSettings> => tenantSettings.parse((await repo.tenant(db)).settings ?? {});
export async function saveSettings(db: Uow, name: string, settings: TenantSettings) {
  const before = await repo.tenant(db);
  await repo.saveTenant(db, name, settings);
  await db.audit('UPDATE', 'Settings', db.ctx.tenantId, { before: { name: before.name, ...before.settings }, after: { name, ...settings } });
  db.afterCommit.push(() => forgetPrincipals(db.ctx.tenantId));
}

/** Blocks growth past the plan. The tenant lock makes parallel requests check one after another. */
export async function enforceLimit(db: Uow, what: 'stores' | 'users' | 'products', adding = 1) {
  await repo.lockTenant(db);
  const u = await repo.usage(db);
  if (!u) throw rule('NO_PLAN', 'This business has no subscription plan');
  const max = { stores: u.maxStores, users: u.maxUsers, products: u.maxProducts }[what];
  if (max !== null && u[what] + adding > max) throw rule('PLAN_LIMIT', `Your ${u.name} plan allows ${max} ${what}. Upgrade to add more.`, { limit: max, used: u[what] });
}

export interface EntityInput { code: string; name: string; countryCode: string; taxRegNo?: string | null; taxRegion?: string | null; address?: string | null; phone?: string | null; email?: string | null; settings?: Record<string, unknown> }
export function checkTaxId(pack: CountryPack, value?: string | null) {
  if (value && !new RegExp(pack.taxId.regex).test(value)) throw rule('INVALID_TAX_ID', `${pack.taxId.label} should look like ${pack.taxId.example}`);
}
/** Creates a legal entity and everything its country needs: tax rules, chart of accounts and a default price list. */
export async function createEntity(db: Uow, i: EntityInput): Promise<number> {
  const c = await countries.current(db, i.countryCode);
  if (!c || c.status !== 'ACTIVE') throw rule('COUNTRY_UNAVAILABLE', 'This country is not available yet');
  const pack = c.pack as CountryPack;
  checkTaxId(pack, i.taxRegNo);
  const id = await db.insert('LegalEntities', { Code: i.code, Name: i.name, CountryCode: pack.code, PackVersion: c.version, CurrencyCode: pack.currency.code, TaxRegNo: i.taxRegNo, TaxRegion: i.taxRegion, Address: i.address, Phone: i.phone, Email: i.email, SettingsJson: JSON.stringify(i.settings ?? {}) });
  await seedTaxes(db, pack);
  await seedAccounts(db, id);
  await seedCategories(db);
  await db.insert('PriceLists', { LegalEntityId: id, Name: `${i.name} standard`, CurrencyCode: pack.currency.code, IsDefault: true });
  await db.audit('CREATE', 'LegalEntities', id, { after: i });
  return id;
}
async function seedCategories(db: Uow) {
  if (!(await categories(db)).length) await db.insertMany('ExpenseCategories', ['Rent', 'Utilities', 'Salaries', 'Transport', 'Repairs', 'Marketing', 'Office supplies', 'Bank charges', 'Other'].map((Name) => ({ Name })));
}
/** Copies tax rules the business does not have yet. A rate it already has for that day or later is left alone, because it may have been corrected here. */
async function seedTaxes(db: Uow, pack: CountryPack) {
  const have = new Set((await countries.taxCodes(db, pack.code)).map((t) => t.code)), had = await countries.taxRates(db, pack.code), num = (v: unknown) => (v == null ? '' : String(Number(v)));
  const same = (r: any) => [r.taxCode, r.component, r.scope, r.jurisdiction ?? '', num(r.priceAbove), num(r.priceUpTo)].join('|'), day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
  const newest = new Map<string, string>(); for (const r of had) if (day(r.effectiveFrom) > (newest.get(same(r)) ?? '')) newest.set(same(r), day(r.effectiveFrom));
  await db.insertMany('TaxCodes', pack.taxCodes.filter((t) => !have.has(t.code)).map((t) => ({ CountryCode: pack.code, Code: t.code, Name: t.name, Taxable: t.taxable, IsDefault: t.isDefault && !have.size })));
  const add = pack.taxRules.filter((r) => r.effectiveFrom > (newest.get(same(r)) ?? '')).sort((x, y) => x.effectiveFrom.localeCompare(y.effectiveFrom));
  if (had.length) for (const r of add) if (newest.has(same(r))) await countries.closeRates(db, { country: pack.code, taxCode: r.taxCode, component: r.component, jurisdiction: r.jurisdiction, scope: r.scope, priceAbove: r.priceAbove, priceUpTo: r.priceUpTo, from: r.effectiveFrom });
  await db.insertMany('TaxRates', add.map((r) => ({ CountryCode: pack.code, TaxCode: r.taxCode, Component: r.component, Label: r.label, Rate: r.rate, Scope: r.scope, Jurisdiction: r.jurisdiction, Sequence: r.sequence, Compound: r.compound, PriceAbove: r.priceAbove, PriceUpTo: r.priceUpTo, EffectiveFrom: r.effectiveFrom, EffectiveTo: r.effectiveTo })));
}
export async function updateEntity(db: Uow, id: number, i: Partial<EntityInput> & { rowVer?: string | null; adoptLatestPack?: boolean }) {
  const e = await countries.entity(db, id);
  if (!e) throw notFound('Legal entity');
  checkTaxId(e.pack, i.taxRegNo);
  const latest = i.adoptLatestPack ? await countries.current(db, e.countryCode) : null;
  if (latest && latest.pack.currency.code !== e.currencyCode) throw rule('CURRENCY_CHANGED', 'The new country version uses another currency. Create a new legal entity instead.');
  await db.update('LegalEntities', id, { Name: i.name, TaxRegNo: i.taxRegNo, TaxRegion: i.taxRegion, Address: i.address, Phone: i.phone, Email: i.email, SettingsJson: i.settings && JSON.stringify({ ...e.settings, ...i.settings }), PackVersion: latest?.version }, i.rowVer);
  if (latest) await seedTaxes(db, latest.pack);
  await db.audit('UPDATE', 'LegalEntities', id, { before: e, after: i });
}

export interface StoreInput { legalEntityId: number; code: string; name: string; address?: string | null; phone?: string | null; timezone: string; taxRegion?: string | null; jurisdictions?: string[]; hours?: unknown; defaultWarehouseId?: number | null; status?: string; rowVer?: string | null }
export async function createStore(db: Uow, i: StoreInput): Promise<number> {
  await enforceLimit(db, 'stores');
  const e = await countries.entity(db, i.legalEntityId);
  if (!e) throw notFound('Legal entity');
  const id = await db.insert('Stores', { LegalEntityId: i.legalEntityId, Code: i.code, Name: i.name, Address: i.address, Phone: i.phone, Timezone: i.timezone, TaxRegion: i.taxRegion, JurisdictionsJson: JSON.stringify(i.jurisdictions ?? []), HoursJson: JSON.stringify(i.hours ?? {}) });
  const wh = await db.insert('Warehouses', { StoreId: id, Code: `${i.code}-MAIN`, Name: `${i.name} stockroom` });
  await db.update('Stores', id, { DefaultWarehouseId: wh });
  await db.insert('Terminals', { StoreId: id, Code: 'T1', Name: 'Till 1' });
  await db.audit('CREATE', 'Stores', id, { after: i, storeId: id });
  db.afterCommit.push(() => forgetPrincipals(db.ctx.tenantId));
  return id;
}
export async function updateStore(db: Uow, id: number, i: Partial<StoreInput>) {
  const s = await db.get('Stores', id, 'Store');
  if (i.status === 'ACTIVE' && s.status !== 'ACTIVE') await enforceLimit(db, 'stores');
  if (i.defaultWarehouseId) { const w = await db.get('Warehouses', i.defaultWarehouseId, 'Warehouse'); if (w.storeId !== id) throw rule('WRONG_STORE', 'Choose a warehouse that belongs to this store'); }
  await db.update('Stores', id, { Name: i.name, Address: i.address, Phone: i.phone, Timezone: i.timezone, TaxRegion: i.taxRegion, JurisdictionsJson: i.jurisdictions && JSON.stringify(i.jurisdictions), HoursJson: i.hours && JSON.stringify(i.hours), DefaultWarehouseId: i.defaultWarehouseId, Status: i.status }, i.rowVer);
  await db.audit('UPDATE', 'Stores', id, { before: s, after: i, storeId: id });
  db.afterCommit.push(() => forgetPrincipals(db.ctx.tenantId));
}

export async function seedRoles(db: Uow): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const r of DEFAULT_ROLES) { const id = await db.insert('Roles', { Name: r.name, Description: r.description, IsSystem: r.name === 'Admin' }); await repo.setRolePermissions(db, id, r.permissions); ids.set(r.name, id); }
  return ids;
}
export async function saveRole(db: Uow, id: number | null, i: { name: string; description?: string | null; permissions: Permission[] }) {
  // Nobody can hand out more than they hold.
  const extra = i.permissions.filter((p) => db.ctx.actorType === 'USER' && db.ctx.perms.get(p) !== 'ALL');
  if (extra.length) throw rule('ESCALATION', 'You can only grant permissions that you have in every store', { permissions: extra });
  let before;
  if (id) {
    const r = await db.get('Roles', id, 'Role');
    if (r.isSystem) throw rule('SYSTEM_ROLE', 'The Admin role cannot be changed');
    before = (await repo.roles(db)).find((x) => x.id === id);
    await db.update('Roles', id, { Name: i.name, Description: i.description ?? null });
  } else id = await db.insert('Roles', { Name: i.name, Description: i.description });
  await repo.setRolePermissions(db, id, i.permissions);
  await db.audit(before ? 'UPDATE' : 'CREATE', 'Roles', id, { before, after: i });
  await keepAnAdmin(db);
  return { id };
}
export async function removeRole(db: Uow, id: number) {
  const r = (await repo.roles(db)).find((x) => x.id === id);
  if (!r) throw notFound('Role');
  if (r.userCount) throw conflict('This role is assigned to people. Move them to another role first.', 'IN_USE');
  if (!await repo.deleteRole(db, id)) throw rule('SYSTEM_ROLE', 'The Admin role cannot be deleted');
  await db.audit('DELETE', 'Roles', id, { before: r });
}
export async function assignRoles(db: Uow, userId: number, roles: { roleId: number; storeId: number | null }[]) {
  const all = await repo.roles(db);
  for (const r of roles) {
    const role = all.find((x) => x.id === r.roleId);
    if (!role) throw notFound('Role');
    const lacking = (role.permissions ?? '').split(',').filter((p: string) => { const s = db.ctx.perms.get(p); return p && db.ctx.actorType === 'USER' && s !== 'ALL' && !(r.storeId && s?.includes(r.storeId)); });
    if (lacking.length) throw rule('ESCALATION', `You cannot assign ${role.name}: it has permissions you do not have`);
  }
  const before = await repo.userRoles(db, userId);
  await repo.setUserRoles(db, userId, roles);
  await db.audit('ROLES_CHANGED', 'Users', userId, { before, after: roles });
  await keepAnAdmin(db);
}
export async function keepAnAdmin(db: Uow) {
  if (!await repo.roleAdmins(db)) throw rule('LAST_ADMIN', 'At least one active person must be able to manage roles');
  db.afterCommit.push(() => forgetPrincipals(db.ctx.tenantId));
}
