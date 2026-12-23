import { D, addDays, type Decimal, type Num } from '@rf/shared';
import { rule } from '../../shared/errors';
import type { Uow } from '../../shared/uow';
import * as repo from './posting.repo';

/** Standard chart of accounts. `key` is how automatic postings find an account; codes and names can be edited. */
export const CHART: { code: string; name: string; type: string; key: string }[] = [
  ['1000', 'Cash in drawers', 'ASSET', 'CASH'], ['1010', 'Bank', 'ASSET', 'BANK'], ['1020', 'Card clearing', 'ASSET', 'CARD'], ['1030', 'Wallet clearing', 'ASSET', 'WALLET'],
  ['1100', 'Accounts receivable', 'ASSET', 'AR'], ['1200', 'Inventory', 'ASSET', 'INVENTORY'], ['1300', 'Input tax recoverable', 'ASSET', 'INPUT_TAX'],
  ['2000', 'Accounts payable', 'LIABILITY', 'AP'], ['2010', 'Goods received, not invoiced', 'LIABILITY', 'GRNI'], ['2100', 'Output tax payable', 'LIABILITY', 'OUTPUT_TAX'], ['2200', 'Loyalty points liability', 'LIABILITY', 'LOYALTY'], ['2050', 'Customer deposits', 'LIABILITY', 'DEPOSITS'], ['2300', 'Expenses payable', 'LIABILITY', 'EXPENSE_PAYABLE'],
  ['3000', 'Opening balance equity', 'EQUITY', 'OPENING'], ['3100', 'Retained earnings', 'EQUITY', 'RETAINED'],
  ['4000', 'Sales', 'INCOME', 'SALES'], ['4010', 'Sales returns', 'INCOME', 'SALES_RETURNS'], ['4020', 'Discounts given', 'INCOME', 'DISCOUNTS'], ['4090', 'Rounding', 'INCOME', 'ROUNDING'], ['4100', 'Other income', 'INCOME', 'OTHER_INCOME'],
  ['5000', 'Cost of goods sold', 'EXPENSE', 'COGS'], ['5100', 'Stock adjustments and shrinkage', 'EXPENSE', 'STOCK_ADJUSTMENT'], ['5200', 'Purchase price variance', 'EXPENSE', 'PRICE_VARIANCE'],
  ['6000', 'General expenses', 'EXPENSE', 'EXPENSE'], ['6100', 'Cash over and short', 'EXPENSE', 'CASH_OVER_SHORT'], ['6200', 'Loyalty rewards', 'EXPENSE', 'LOYALTY_EXPENSE'],
].map(([code, name, type, key]) => ({ code, name, type, key }));

export interface PostLine { account: string | number; debit?: Num; credit?: Num; party?: { type: 'CUSTOMER' | 'SUPPLIER'; id: number } | null; memo?: string | null }
export interface PostInput { entityId: number; storeId?: number | null; date: string; sourceType: string; sourceId: number | null; memo?: string; lines: PostLine[]; reversalOfId?: number; /** Use the first open day when the period is closed (late offline sales). */ shiftIfClosed?: boolean }

/** The only way money reaches the ledger: checks the period is open, every account is valid, and debits equal credits. */
export async function post(db: Uow, i: PostInput): Promise<number> {
  const locked = await repo.lockedThrough(db, i.entityId);
  let date = i.date;
  if (locked && date <= locked) {
    if (!i.shiftIfClosed) throw rule('PERIOD_CLOSED', `The books are closed through ${locked}. Use a later date.`);
    date = addDays(locked, 1);
  }
  const system = new Map((await repo.systemAccounts(db, i.entityId)).map((a) => [a.systemKey, a.id]));
  const merged = new Map<string, { AccountId: number; PartyType: string | null; PartyId: number | null; Memo: string | null; net: Decimal }>();
  let debit = D(0), credit = D(0);
  for (const l of i.lines) {
    const accountId = typeof l.account === 'number' ? l.account : system.get(l.account);
    if (!accountId) throw rule('ACCOUNT_MISSING', `No account is set up for ${l.account}`);
    debit = debit.plus(l.debit ?? 0); credit = credit.plus(l.credit ?? 0);
    const k = `${accountId}|${l.party?.type ?? ''}|${l.party?.id ?? ''}|${l.memo ?? ''}`;
    const m = merged.get(k) ?? { AccountId: accountId, PartyType: l.party?.type ?? null, PartyId: l.party?.id ?? null, Memo: l.memo ?? null, net: D(0) };
    m.net = m.net.plus(l.debit ?? 0).minus(l.credit ?? 0); merged.set(k, m);
  }
  if (!debit.eq(credit)) throw rule('UNBALANCED', `Debits (${debit}) and credits (${credit}) must be equal`);
  const manual = i.lines.filter((l) => typeof l.account === 'number').map((l) => l.account as number);
  if (manual.length) {
    const ok = new Set((await repo.accountsIn(db, i.entityId, manual)).filter((a) => a.status === 'ACTIVE').map((a) => a.id));
    if (manual.some((m) => !ok.has(m))) throw rule('ACCOUNT_MISSING', 'One of the accounts is inactive or belongs to another entity');
  }
  const rows = [...merged.values()].filter((m) => !m.net.isZero());
  if (!rows.length) return 0;
  const entryId = await db.insert('JournalEntries', { LegalEntityId: i.entityId, StoreId: i.storeId ?? null, EntryDate: date, SourceType: i.sourceType, SourceId: i.sourceId, Memo: i.memo ?? null, ReversalOfId: i.reversalOfId ?? null, PostedBy: db.ctx.userId });
  await db.insertMany('JournalLines', rows.map(({ net, ...r }) => ({ EntryId: entryId, ...r, Debit: net.gt(0) ? net : D(0), Credit: net.lt(0) ? net.neg() : D(0) })));
  return entryId;
}
export async function seedAccounts(db: Uow, entityId: number) {
  await db.insertMany('Accounts', CHART.map((a) => ({ LegalEntityId: entityId, Code: a.code, Name: a.name, Type: a.type, SystemKey: a.key })));
}
