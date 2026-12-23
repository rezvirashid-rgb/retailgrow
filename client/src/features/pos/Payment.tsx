import { D, formatMoney } from '@rf/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Banknote, Building2, CreditCard, Gift, Printer, Smartphone, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { InvoiceDocument } from '@rf/shared';
import { useSession, type Store, type Tender } from '@/app/session';
import { printCopy, type PrintCopy } from '@/components/invoice';
import { Dialog } from '@/components/overlay';
import { Alert, Button, errorText, Field, IconButton, Input } from '@/components/ui';
import { api, ApiError } from '@/services/api';
import { record } from '@/services/offline-store';
import { cx } from '@/utils/cx';
import { count, money } from '@/utils/format';
import { ApprovalFields, noApprover } from './Approval';
import { cartRequest, type Cart } from './cart';
import { localSale, type Rights } from './offline';
import type { Quote } from './Pos';
import type { Offline } from './use-offline';

const ICON: Record<string, LucideIcon> = { CASH: Banknote, CARD: CreditCard, WALLET: Smartphone, BANK: Building2, POINTS: Gift };
interface Paid { method: string; label: string; kind: string; amount: string; reference: string }
interface Done { /** Set for a sale made without a connection. */ document?: InvoiceDocument; saleId: number | null; number: string; total: string; change: string; credit: string }
/** Likely notes a customer hands over: the next round amounts above what is due. */
function handOver(due: number, western: boolean) { const steps = western ? [1, 5, 10, 20, 50, 100] : [50, 100, 500, 1000, 5000]; return [...new Set(steps.map((s) => Math.ceil(due / s) * s))].filter((v) => v > due).slice(0, 3); }

export function Payment({ cart, quote, off, alone, may, store, terminalId, onClose, onSold }: { cart: Cart; quote: Quote; off: Offline; alone: boolean; may: Rights; store: Store; terminalId: number; onClose: () => void; onSold: () => void }) {
  const { can, me } = useSession(), client = useQueryClient(), fmt = store.country.currency, show = (v: Parameters<typeof money>[0]) => money(v, fmt);
  const points = useQuery({ queryKey: ['loyalty', cart.customer?.id, store.legalEntityId], queryFn: () => api.get<{ accounts: { usable: number; worth: string }[] }>(`/customers/${cart.customer!.id}/loyalty`, { entityId: store.legalEntityId }), enabled: !!cart.customer && me.plan.features.includes('loyalty') });
  const member = points.data?.accounts[0], tenders: Pick<Tender, 'code' | 'label' | 'kind'>[] = [...store.country.tenders, ...(!alone && member && member.usable > 0 ? [{ code: 'POINTS', label: `Points (${count(member.usable)})`, kind: 'POINTS' as const }] : [])];
  const [paid, setPaid] = useState<Paid[]>([]), [method, setMethod] = useState(tenders[0].code), kind = tenders.find((t) => t.code === method)?.kind ?? 'CASH';
  const cashOnly = kind === 'CASH' && paid.every((p) => p.kind === 'CASH'), due = D(cashOnly ? quote.cashTotal : quote.total), left = due.minus(paid.reduce((a, p) => a.plus(p.amount), D(0)));
  const suggested = (kind === 'POINTS' && left.gt(member!.worth) ? D(member!.worth) : left).toFixed(fmt.decimals), [typed, setTyped] = useState<string | null>(null), amount = typed ?? suggested, [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [lost, setLost] = useState<Paid[] | null>(null), [sold, setSold] = useState<Done | null>(null), input = useRef<HTMLInputElement>(null);
  const [approver, setApprover] = useState(noApprover), needs = quote.needsApproval;
  const valid = /^\d{1,11}(\.\d{1,4})?$/.test(amount.trim()), now = valid ? D(amount) : D(0), covers = now.gte(left), change = now.minus(left);
  useEffect(() => { input.current?.select(); }, [method, paid.length]);

  /** Saves the sale on this till. It carries the same reference as an online try, so the server keeps only one of them. */
  async function finishHere(payments: Paid[]) {
    setBusy(true); setError(null);
    try {
      const s = localSale(await off.kit(), cart, may, payments, me.user);
      const q = await record(terminalId, s.fy, (seq) => { const { number: _, ...x } = s.make(seq); return { ...x, clientRef: cart.key, tenantId: me.tenant.id, storeId: store.id, terminalId, at: x.document.issuedAt }; });
      setSold({ document: q.document, saleId: null, number: q.document.number, total: q.document.total, change: q.document.change, credit: '0' }); void client.invalidateQueries({ queryKey: ['offline-kit'] });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function finish(payments: Paid[], credit = false) {
    if (alone) return finishHere(payments);
    setBusy(true); setError(null); setLost(null);
    try {
      const r = await api.post<Done>('/sales/checkout', { ...cartRequest(cart), clientRef: cart.key, terminalId, credit, payments: payments.map((p) => ({ method: p.method, amount: p.amount, reference: p.reference || null })), approval: needs.length ? { userId: Number(approver.userId), pin: approver.pin } : undefined }, cart.key, undefined, 20_000);
      setSold(r); for (const k of ['pos-items', 'dashboard', 'sales', 'stock', 'shift-report', 'loyalty']) void client.invalidateQueries({ queryKey: [k] });
    } catch (e) { if (e instanceof ApiError && e.status === 0 && off.ready && !credit && !payments.some((p) => p.kind === 'POINTS')) return setLost(payments); setError(e instanceof ApiError && e.code === 'IDEMPOTENCY_MISMATCH' ? 'An earlier try at this sale already went through. Check the sales register before you sell these items again.' : e instanceof ApiError && e.fields.length ? e.fields.map((f) => f.message).join('. ') : errorText(e)); setApprover((a) => ({ ...a, pin: '' })); } finally { setBusy(false); }
  }
  function submit() {
    if (busy) return; if (!valid || now.lte(0) && left.gt(0)) return setError('Enter the amount paid');
    if (needs.length && alone) return setError(`${needs.join('. ')}. A supervisor can only approve this with a connection.`);
    if (needs.length && (!approver.userId || !approver.pin)) return setError('A supervisor must choose their name and enter their PIN');
    const next = { method, label: tenders.find((t) => t.code === method)!.label, kind, amount: now.toFixed(fmt.decimals), reference: reference.trim() }, all = [...paid, next].filter((p) => D(p.amount).gt(0));
    if (covers) return void finish(all);
    setPaid(all); setTyped(null); setReference(''); setError(null);
  }
  if (sold) return <Sold sale={sold} store={store} onNext={onSold} />;
  if (lost) return <Dialog open size="sm" onClose={() => setLost(null)} title="The connection dropped"><p className="text-soft">This sale may not have been saved. Finish it on this till, and it is sent when the connection is back. It can never be recorded twice.</p>{error && <div className="mt-4"><Alert tone="bad">{error}</Alert></div>}<div className="mt-6 grid grid-cols-2 gap-2"><Button size="lg" disabled={busy} onClick={() => void finish(lost)}>Try again</Button><Button size="lg" variant="primary" autoFocus busy={busy} onClick={() => void finishHere(lost)}>Finish here</Button></div></Dialog>;
  return (
    <Dialog open onClose={busy ? () => {} : onClose} title="Take payment" size="md">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-soft">{paid.length ? 'Still to pay' : 'To pay'}</p><p className="mb-5 text-[2.75rem] leading-none font-semibold tracking-[-0.035em]" aria-live="polite">{show(left)}</p>
        {paid.length > 0 && <ul className="mb-4 divide-y divide-line rounded-lg border border-line px-3">{paid.map((p, i) => <li key={i} className="flex h-10 items-center gap-3"><span className="flex-1 font-medium">{p.label}{p.reference && <span className="text-faint"> {p.reference}</span>}</span><span className="num font-semibold">{show(p.amount)}</span><IconButton size="sm" label={`Remove ${p.label} payment`} icon={X} onClick={() => { setPaid(paid.filter((_, x) => x !== i)); setTyped(null); }} /></li>)}</ul>}
        <div role="radiogroup" aria-label="Payment method" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">{tenders.map((t) => { const Icon = ICON[t.kind] ?? CreditCard, on = t.code === method; return <button key={t.code} type="button" role="radio" aria-checked={on} onClick={() => { setMethod(t.code); setTyped(null); setError(null); }} className={cx('flex h-12 items-center gap-2.5 rounded-md border px-3 text-left font-semibold transition-colors', on ? 'border-brand bg-brand-soft text-brand-text ring-1 ring-brand' : 'border-line-strong hover:bg-hover')}><Icon className="size-4 shrink-0" aria-hidden /><span className="truncate">{t.label}</span></button>; })}</div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={kind === 'CASH' ? 'Cash received' : 'Amount'}>{(a) => <input {...a} ref={input} autoFocus inputMode="decimal" value={amount} onChange={(e) => { setTyped(e.target.value); setError(null); }} className="field num h-12 text-lg font-semibold" />}</Field>
          {kind === 'CASH' ? <div><p className="mb-1.5 font-semibold">Quick amounts</p><div className="grid grid-cols-3 gap-2">{handOver(left.toNumber(), fmt.grouping === 'WESTERN').map((v) => <Button key={v} className="num h-12 min-w-0 px-1" onClick={() => { setTyped(String(v)); input.current?.focus(); }}>{formatMoney(v, { ...fmt, decimals: 0 }, { symbol: false })}</Button>)}</div></div> : kind !== 'POINTS' && <Input label="Reference" optional value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} hint="Approval or transaction number" />}
        </div>
        {kind === 'CASH' && change.gt(0) && <p className="mt-4 flex items-baseline justify-between rounded-lg bg-brand-soft px-4 py-3 text-brand-text"><span className="font-semibold">Change to give</span><span className="num text-2xl font-semibold">{show(change)}</span></p>}
        <div className="mt-5 empty:hidden"><ApprovalFields reasons={alone ? [] : needs} perm="pos.approve" storeId={store.id} value={approver} onChange={setApprover} /></div>
        {error && <div className="mt-4"><Alert tone="bad">{error}</Alert></div>}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          {!alone && cart.customer && can('pos.credit_sale', store.id) && left.gt(0) ? <Button variant="quiet" disabled={busy} onClick={() => void finish(paid, true)}>Put {show(left)} on {cart.customer.name.split(' ')[0]}’s account</Button> : <span />}
          <Button type="submit" variant="primary" size="lg" busy={busy} className="min-w-48">{covers ? 'Complete sale' : 'Add payment'}</Button>
        </div>
      </form>
    </Dialog>
  );
}
function Sold({ sale, store, onNext }: { sale: Done; store: Store; onNext: () => void }) {
  const fmt = store.country.currency, change = D(sale.change), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const print = async () => { setBusy(true); setError(null); try { printCopy(sale.document ? { document: sale.document, copy: 1, label: null } : await api.post<PrintCopy>(`/sales/${sale.saleId}/print`), 'receipt'); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); void print(); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); });
  return (
    <Dialog open onClose={onNext} title="Sale complete" size="sm">
      <p className="text-soft">{change.gt(0) ? 'Give change' : 'Paid'}</p><p className="mt-1 text-5xl font-semibold tracking-[-0.035em]" role="status">{money(change.gt(0) ? change : sale.total, fmt)}</p>
      <p className="mt-3 text-soft">Invoice <span className="num font-semibold text-text">{sale.number}</span>{change.gt(0) && `, total ${money(sale.total, fmt)}`}{Number(sale.credit) > 0 && `, ${money(sale.credit, fmt)} on account`}</p>
      {sale.document && <p className="mt-3 text-sm text-warn-text">Saved on this till. It is sent when the connection is back.</p>}
      {error && <div className="mt-4"><Alert tone="bad">{error}</Alert></div>}
      <div className="mt-6 grid grid-cols-2 gap-2"><Button size="lg" icon={Printer} busy={busy} onClick={() => void print()}>Print</Button><Button size="lg" variant="primary" autoFocus onClick={onNext}>Next sale<ArrowRight className="size-4" aria-hidden /></Button></div>
    </Dialog>
  );
}
