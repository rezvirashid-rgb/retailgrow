import { businessDate, fiscalYearOf, formatDocumentNumber, type CountryPack, type TaxContext, type TaxRule } from '@rf/shared';
import { notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import * as repo from './countries.repo';
import { takeSequence } from './sequences.repo';

export interface EntityContext { entity: Row; pack: CountryPack; store: Row; today: string }
/** Store + legal entity + the country pack version the entity runs on. */
export async function storeContext(db: Uow, storeId: number, at = new Date()): Promise<EntityContext> {
  const store = await repo.store(db, storeId);
  if (!store) throw notFound('Store');
  if (store.status !== 'ACTIVE') throw rule('STORE_INACTIVE', 'This store is not active');
  const e = (await repo.entity(db, store.legalEntityId))!;
  const { pack, ...entity } = e;
  return { store, entity, pack, today: businessDate(at, store.timezone) };
}
export async function entityContext(db: Uow, entityId: number) {
  const e = await repo.entity(db, entityId);
  if (!e) throw notFound('Legal entity');
  const { pack, ...entity } = e;
  return { entity: entity as Row, pack: pack as CountryPack };
}
export async function taxContext(db: Uow, c: { pack: CountryPack; store: Row; entity: Row }, date: string, o: { interRegion?: boolean; exempt?: boolean; jurisdictions?: string[] | null } = {}): Promise<TaxContext & { rules: TaxRule[] }> {
  const [rules, codes] = [await repo.taxRulesOn(db, c.entity.countryCode, date), await repo.taxCodes(db, c.entity.countryCode)];
  return { rules, nonTaxableCodes: codes.filter((t) => !t.taxable).map((t) => t.code), pricesIncludeTax: c.pack.pricesIncludeTax, rounding: c.pack.taxRounding, date, decimals: c.pack.currency.decimals,
    interRegion: o.interRegion ?? false, exempt: o.exempt ?? false, jurisdictions: o.jurisdictions?.length ? o.jurisdictions : c.store.jurisdictions };
}
/**
 * Takes the next tax document number. Numbers are consecutive per entity, document type, series and fiscal year.
 * Call it late in the transaction: it holds the series lock until commit.
 */
export async function nextTaxNumber(db: Uow, c: { entity: Row; pack: CountryPack }, docType: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE', series: string, date: string) {
  const fy = fiscalYearOf(date, { ...c.pack.fiscalYear, ...(c.entity.settings?.fiscalYear ?? {}) });
  const seq = await takeSequence(db, c.entity.id, docType, series, fy.short);
  const number = formatDocumentNumber(c.entity.settings?.numberFormat ?? c.pack.invoice.numberFormat, { series, fy: fy.short, seq });
  if (number.length > c.pack.invoice.maxNumberLength) throw rule('NUMBER_TOO_LONG', `Document number ${number} is longer than the ${c.pack.invoice.maxNumberLength} characters allowed`);
  return { number, fiscalYear: fy.label, seq };
}
export const listCountries = repo.list;
