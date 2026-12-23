import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { useSession } from '@/app/session';
import { Picker } from '@/components/ui';
import { useEntities } from '@/features/catalog/Products';
import { api } from '@/services/api';
import { today } from '@/utils/format';

export interface Period { legalEntityId: number; name: string; currencyCode: string; countryCode: string; lockedThrough: string | null; lockedAt: string | null; lockedByName: string | null; fiscalYear: { label: string; start: string; end: string } }
export const usePeriods = () => useQuery({ queryKey: ['finance', 'periods'], queryFn: () => api.get<Period[]>('/finance/periods'), staleTime: 60_000 });
/** The company and dates every finance page works on, kept in the address bar so a page can be shared or reloaded. */
export function useBooks(span: 'range' | 'upto' | 'none' = 'range') {
  const [params, setParams] = useSearchParams(), { me, store, currency } = useSession(), entities = useEntities(), periods = usePeriods(), entityId = Number(params.get('entityId')) || store.legalEntityId, entity = entities.data?.find((e) => e.id === entityId), fmt = currency(entity?.currencyCode ?? store.currencyCode), now = today(me.stores.find((s) => s.legalEntityId === entityId)?.timezone), fy = periods.data?.find((p) => p.legalEntityId === entityId)?.fiscalYear;
  const from = params.get('from') ?? `${now.slice(0, 8)}01`, to = params.get('to') ?? now, set = (p: Record<string, string>) => setParams((o) => { const n = new URLSearchParams(o); for (const [k, v] of Object.entries(p)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const lastMonth = () => { const d = new Date(`${now.slice(0, 8)}01T00:00:00Z`); d.setUTCDate(0); const e = d.toISOString().slice(0, 10); return { from: `${e.slice(0, 8)}01`, to: e }; }, presets: [string, { from: string; to: string }][] = [['This month', { from: `${now.slice(0, 8)}01`, to: now }], ['Last month', lastMonth()], ...(fy ? [[`Fiscal year ${fy.label}`, { from: fy.start.slice(0, 10), to: now }] as [string, { from: string; to: string }]] : [])], hit = presets.find(([, r]) => r.from === from && r.to === to)?.[0] ?? '';
  const bar = <>
    {(entities.data?.length ?? 0) > 1 && <Picker label="Company" value={entityId} onChange={(e) => set({ entityId: e.target.value })}>{entities.data!.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Picker>}
    {span === 'range' && <><Picker label="Period" value={hit} onChange={(e) => { const r = presets.find(([l]) => l === e.target.value)?.[1]; if (r) set(r); }}>{!hit && <option value="">Chosen dates</option>}{presets.map(([l]) => <option key={l}>{l}</option>)}</Picker><span className="flex items-center gap-1.5"><input type="date" aria-label="From" value={from} max={to} onChange={(e) => e.target.value && set({ from: e.target.value })} className="field w-36" /><ArrowRight className="size-3.5 text-faint" aria-hidden /><input type="date" aria-label="To" value={to} min={from} onChange={(e) => e.target.value && set({ to: e.target.value })} className="field w-36" /></span></>}
    {span === 'upto' && <input type="date" aria-label="On" value={to} onChange={(e) => e.target.value && set({ to: e.target.value })} className="field w-36" />}</>;
  return { entityId, entity, fmt, from, to, now, set, params, bar, query: `entityId=${entityId}&from=${from}&to=${to}` };
}
/** Where a ledger entry came from. */
export const ORIGIN: Record<string, [label: string, to?: (id: number) => string]> = {
  Sale: ['Sale', (i) => `/sales/${i}`], Return: ['Customer return', (i) => `/returns/${i}`], Shift: ['Till opening', (i) => `/shifts/${i}`], ShiftClose: ['Till closing', (i) => `/shifts/${i}`], CashMovement: ['Cash in or out'], OrderPayment: ['Order payment'], OrderRefund: ['Order refund'], Grn: ['Goods received', (i) => `/goods-receipts/${i}`], SupplierInvoice: ['Supplier invoice', (i) => `/supplier-invoices/${i}`], PurchaseReturn: ['Return to supplier', (i) => `/purchase-returns/${i}`],
  StockAdjustment: ['Stock adjustment', (i) => `/stock/adjustments/${i}`], StockCount: ['Stock count', (i) => `/stock/counts/${i}`], StockTransfer: ['Transfer', (i) => `/stock/transfers/${i}`], Expense: ['Expense', (i) => `/expenses/${i}`], ExpensePayment: ['Expense paid', (i) => `/expenses/${i}`], PartyPayment: ['Payment'], Manual: ['Manual entry'], LoyaltyValue: ['Loyalty points'], LoyaltyAdjust: ['Loyalty points'], LoyaltyExpiry: ['Points expired'],
};
export const origin = (type: string) => ORIGIN[type]?.[0] ?? type.replace(/([a-z])([A-Z])/g, '$1 $2');
