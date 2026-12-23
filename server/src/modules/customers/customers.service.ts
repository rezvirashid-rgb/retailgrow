import type { CountryPack } from '@rf/shared';
import { conflict, notFound, rule } from '../../shared/errors';
import type { Uow } from '../../shared/uow';
import * as countries from '../countries/countries.repo';
import { getSettings } from '../settings/settings.service';
import * as repo from './customers.repo';

/** Digits only, with the country prefix and leading zeros removed, so 01711-000000 and +8801711000000 match. */
export function normalizePhone(phone: string | null | undefined, prefix: string | null, /** Calling codes of the other countries this business trades in. */ others: string[] = []): string | null {
  if (!phone) return null;
  const abroad = /^\s*(\+|00)/.test(phone), codes = [prefix, ...(abroad ? others : [])].map((x) => x?.replace(/\D/g, '') ?? '').filter(Boolean);
  let d = phone.replace(/\D/g, '').replace(/^00/, '');
  const code = codes.find((c) => d.startsWith(c) && (abroad || d.length > 10)); if (code) d = d.slice(code.length);
  return d.replace(/^0+/, '') || null;
}
/** Reads numbers as the home store's country writes them. A number with a calling code is recognised wherever it is entered. */
async function phoneReader(db: Uow, storeId: number | null | undefined): Promise<(phone: string | null | undefined) => string | null> {
  const s = storeId ? await countries.store(db, storeId) : null, home = s ? ((await countries.entity(db, s.legalEntityId))!.pack as CountryPack).phonePrefix : null, others = await countries.phonePrefixes(db);
  return (phone) => normalizePhone(phone, home, others);
}
export interface CustomerInput { name?: string; phone?: string | null; email?: string | null; taxRegNo?: string | null; birthDate?: string | null; anniversary?: string | null; tags?: string[]; source?: string; notes?: string | null; creditLimit?: string; taxExempt?: boolean; exemptCertificate?: string | null; exemptUntil?: string | null; homeStoreId?: number | null; status?: string; addresses?: any[]; consents?: { channel: string; granted: boolean }[]; confirmDuplicate?: boolean; rowVer?: string | null }
const columns = (i: CustomerInput) => ({ Name: i.name, Phone: i.phone, Email: i.email === undefined ? undefined : i.email?.toLowerCase() ?? null, TaxRegNo: i.taxRegNo, BirthDate: i.birthDate, Anniversary: i.anniversary, TagsJson: i.tags && JSON.stringify(i.tags), Source: i.source, Notes: i.notes, CreditLimit: i.creditLimit, TaxExempt: i.taxExempt, ExemptCertificate: i.exemptCertificate, ExemptUntil: i.exemptUntil, HomeStoreId: i.homeStoreId, Status: i.status });

async function checkDuplicate(db: Uow, i: CustomerInput, phoneNorm: string | null, notId: number | null) {
  const { duplicateMatch: m } = await getSettings(db);
  const found = await repo.matches(db, { phone: m.phone ? phoneNorm : null, email: m.email ? i.email?.toLowerCase() ?? null : null, notId });
  if (found.length && (m.action === 'BLOCK' || !i.confirmDuplicate)) throw conflict(`${found[0].name} already has this ${phoneNorm && normalizePhone(found[0].phone, null)?.endsWith(phoneNorm) ? 'phone number' : 'phone or email'}`, 'DUPLICATE_CUSTOMER', { matches: found, canConfirm: m.action === 'WARN' });
}
export async function create(db: Uow, i: CustomerInput): Promise<{ id: number; code: string }> {
  const home = i.homeStoreId ?? db.ctx.storeId, norm = (await phoneReader(db, home))(i.phone);
  await checkDuplicate(db, i, norm, null);
  if (i.taxExempt && !i.exemptCertificate) throw rule('CERTIFICATE_REQUIRED', 'Enter the exemption certificate number');
  const code = await db.nextNumber('CUS');
  const id = await db.insert('Customers', { ...columns(i), Code: code, PhoneNorm: norm, HomeStoreId: home });
  if (i.addresses) await repo.setAddresses(db, id, i.addresses);
  for (const c of i.consents ?? []) await setConsent(db, id, c.channel, c.granted, i.source ?? 'STORE');
  await db.audit('CREATE', 'Customers', id, { after: i });
  await db.emit('customer.created', { customerId: id });
  return { id, code };
}
export async function update(db: Uow, id: number, i: CustomerInput) {
  const cur = await db.get('Customers', id, 'Customer');
  const norm = i.phone === undefined ? undefined : (await phoneReader(db, i.homeStoreId ?? cur.homeStoreId ?? db.ctx.storeId))(i.phone);
  if ((norm && norm !== cur.phoneNorm) || (i.email && i.email.toLowerCase() !== cur.email)) await checkDuplicate(db, i, norm ?? null, id);
  if ((i.taxExempt ?? cur.taxExempt) && !(i.exemptCertificate === undefined ? cur.exemptCertificate : i.exemptCertificate)) throw rule('CERTIFICATE_REQUIRED', 'Enter the exemption certificate number');
  await db.update('Customers', id, { ...columns(i), PhoneNorm: norm }, i.rowVer);
  if (i.addresses) await repo.setAddresses(db, id, i.addresses);
  for (const c of i.consents ?? []) await setConsent(db, id, c.channel, c.granted, 'STAFF');
  await db.audit('UPDATE', 'Customers', id, { before: cur, after: i });
}
export async function setConsent(db: Uow, customerId: number, channel: string, granted: boolean, source: string) {
  if (!await db.find('Customers', customerId)) throw notFound('Customer');
  const cur = (await repo.consents(db, customerId)).find((c) => c.channel === channel);
  if (cur?.granted === granted) return;
  await repo.upsertConsent(db, customerId, channel, granted, source);
  await db.insert('ConsentHistory', { CustomerId: customerId, Channel: channel, Granted: granted, Source: source, ActorId: db.ctx.userId });
}
export async function detail(db: Uow, id: number) {
  const c = await db.get('Customers', id, 'Customer');
  return { ...c, addresses: await repo.addresses(db, id), consents: await repo.consents(db, id), groups: await repo.groupsOf(db, id), balances: await repo.balance(db, id) };
}
export async function addNote(db: Uow, customerId: number, body: string) { await db.get('Customers', customerId, 'Customer'); return { id: await db.insert('CustomerNotes', { CustomerId: customerId, Body: body, AuthorId: db.ctx.userId, AuthorName: db.ctx.userName }) }; }
/** CSV columns: name, phone, email, birthDate, tags (separated by |). Existing customers are skipped, not duplicated. */
export async function importCustomers(db: Uow, rows: Record<string, string>[], dryRun: boolean) {
  const read = await phoneReader(db, db.ctx.storeId), errors: { row: number; message: string }[] = [], seen = new Set<string>(); let imported = 0, skipped = 0;
  for (const [n, r] of rows.entries()) {
    const row = n + 2;
    if (!r.name) { errors.push({ row, message: 'Name is missing' }); continue; }
    if (r.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) { errors.push({ row, message: 'Email is not valid' }); continue; }
    if (r.birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(r.birthDate) || Number.isNaN(Date.parse(r.birthDate)))) { errors.push({ row, message: 'Birth date must be YYYY-MM-DD' }); continue; }
    const norm = read(r.phone), k = norm ?? r.email?.toLowerCase();
    if ((k && seen.has(k)) || (await repo.matches(db, { phone: norm, email: r.email?.toLowerCase() || null, notId: null })).length) { skipped++; continue; }
    if (k) seen.add(k);
    if (!dryRun) await create(db, { name: r.name, phone: r.phone || null, email: r.email || null, birthDate: r.birthDate || null, tags: r.tags ? r.tags.split('|').map((t) => t.trim()).filter(Boolean) : [], source: 'IMPORT', confirmDuplicate: true });
    imported++;
  }
  return { errors: errors.slice(0, 200), imported: dryRun ? 0 : imported, ready: imported, skipped };
}
