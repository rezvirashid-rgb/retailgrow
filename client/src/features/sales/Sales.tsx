import { D, type CurrencyFormat } from '@rf/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Printer, Receipt, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/data-table';
import { printCopy, type PrintCopy } from '@/components/invoice';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { Back, Facts, Load } from '@/components/record';
import { Alert, Badge, Button, Card, Empty, errorText, PageHeader, Picker, Select, sentence, Skeleton, Status, TextArea } from '@/components/ui';
import { ApprovalFields, noApprover } from '@/features/pos/Approval';
import { TillField, useTill } from '@/features/pos/till';
import { api, ApiError } from '@/services/api';
import { count, dateTime, dayLabel, money, moneyRound } from '@/utils/format';

export interface SaleRow { id: number; number: string; soldAt: string; businessDate: string; storeId: number; storeName: string; channel: string; cashierName: string | null; customerId: number | null; customerName: string | null; currencyCode: string; total: string; tax: string; returnedTotal: string; status: string; methods: string | null }
interface Totals { currencyCode: string; count: number; discount: string; tax: string; total: string; refunded: string }
export const CHANNEL: Record<string, string> = { POS: 'Till', ORDER: 'Order', OFFLINE: 'Till, offline', API: 'Online', ONLINE: 'Online shop', STORE: 'Store' };
export const useTenders = () => { const { me } = useSession(), all = me.stores.flatMap((s) => s.country.tenders); return { all: [...new Map(all.map((t) => [t.code, t.label]))] as [string, string][], label: (c: string) => all.find((t) => t.code === c)?.label ?? ({ CREDIT: 'Customer account', POINTS: 'Points' }[c] ?? c) }; };

export function SalesList() {
  const { currency, me } = useSession(), tenders = useTenders(), zone = (id: number) => me.stores.find((s) => s.id === id)?.timezone;
  return <ListPage<SaleRow> title="Sales" path="/sales" csv pass={['customerId', 'cashierId', 'productId']} search="Invoice, customer or phone" open={(r) => `/sales/${r.id}`}
    filters={[{ name: 'from', label: 'From', day: true }, { name: 'to', label: 'To', day: true }, { name: 'status', label: 'Status', all: 'Any status', options: [['COMPLETED', 'Completed'], ['PARTIALLY_RETURNED', 'Partially returned'], ['RETURNED', 'Returned']] }, { name: 'method', label: 'Payment', all: 'Any payment', options: tenders.all }, { name: 'channel', label: 'Channel', all: 'Any channel', options: [['POS', 'Till'], ['ORDER', 'Order'], ['OFFLINE', 'Till, offline'], ['API', 'Online']] }]}
    summary={(m) => <Summary totals={m?.totals as Totals[] | undefined} />}
    empty={<Empty icon={Receipt} title="No sales yet">Sales appear here as soon as the first one is rung up.</Empty>}
    columns={[
      { key: 'number', header: 'Invoice', sort: 'number', cell: (r) => <Link to={`/sales/${r.id}`} className="num font-semibold hover:underline">{r.number}</Link> },
      { key: 'soldAt', header: 'Sold', sort: 'soldAt', cell: (r) => <span className="whitespace-nowrap">{dateTime(r.soldAt, zone(r.storeId))}</span> },
      { key: 'customer', header: 'Customer', sort: 'customerName', cell: (r) => r.customerName ?? <span className="text-faint">Walk-in</span> },
      { key: 'store', header: 'Store', cell: (r) => <><span className="whitespace-nowrap">{r.storeName}</span><span className="block text-xs text-faint">{r.cashierName}</span></> },
      { key: 'methods', header: 'Paid by', cell: (r) => (r.methods ? [...new Set(r.methods.split(', '))].map(tenders.label).join(', ') : <span className="text-faint">On account</span>) },
      { key: 'status', header: 'Status', cell: (r) => <Status value={r.status} /> },
      { key: 'total', header: 'Total', align: 'right', sort: 'total', cell: (r) => <><span className="font-semibold">{money(r.total, currency(r.currencyCode))}</span>{Number(r.returnedTotal) > 0 && <span className="block text-xs text-soft">− {money(r.returnedTotal, currency(r.currencyCode))} returned</span>}</> },
    ]} />;
}
/** One block per currency: amounts in different currencies are never added together. */
function Summary({ totals }: { totals: Totals[] | undefined }) {
  const { currency } = useSession();
  if (!totals) return <Skeleton className="mb-4 h-20 rounded-xl" />;
  if (!totals.length) return null;
  return <div className="mb-4 flex flex-wrap gap-3">{totals.map((t) => { const f = currency(t.currencyCode); return <div key={t.currencyCode} className="card flex-1 px-5 py-4"><p className="text-soft">{t.currencyCode} after returns</p><p className="text-2xl font-semibold tracking-[-0.02em]">{moneyRound(D(t.total).minus(t.refunded), f)}</p><p className="mt-0.5 text-xs text-soft">{count(t.count)} sales, {moneyRound(t.tax, f)} tax, {moneyRound(t.refunded, f)} refunded</p></div>; })}</div>;
}

interface SaleLine { id: number; variantId: number; productId: number; sku: string; title: string; variantName: string | null; quantity: string; unit: string; unitPrice: string; lineDiscount: string; orderDiscount: string; taxable: string; tax: string; total: string; returnedQty: string; returnUntil: string | null; unitCost?: string }
interface Sale extends Omit<SaleRow, 'customerName'> {
  subtotal: string; discount: string; taxable: string; roundOff: string; creditAmount: string; costTotal?: string; note: string | null; printCount: number; orderId: number | null; pointsEarned: number; pointsRedeemed: number; currency: CurrencyFormat; customer: { id: number; name: string | null } | null; buyer: { name: string | null; address: string | null; taxRegNo: string | null } | null;
  lines: SaleLine[]; payments: { id: number; tenderCode: string; amount: string; reference: string | null; refundedAmount: string; status: string }[]; returns: { id: number; requestNo: string; number: string | null; status: string; total: string; createdAt: string; reason: string }[];
}
export function SaleDetail() {
  const { id } = useParams(), q = useQuery({ queryKey: ['sales', 'one', id], queryFn: () => api.get<Sale>(`/sales/${id}`) });
  return <><Back to="/sales">Sales</Back><Load query={q}>{(s) => <SaleView sale={s} />}</Load></>;
}
function SaleView({ sale: s }: { sale: Sale }) {
  const { can, me } = useSession(), tenders = useTenders(), store = me.stores.find((x) => x.id === s.storeId), fmt = s.currency, show = (v: string) => money(v, fmt), [busy, setBusy] = useState<string | null>(null), [returning, setReturning] = useState(false);
  const left = s.lines.some((l) => D(l.quantity).gt(l.returnedQty)), print = async (size: 'receipt' | 'page') => { setBusy(size); try { printCopy(await api.post<PrintCopy>(`/sales/${s.id}/print`), size); } catch (e) { toast(errorText(e), true); } finally { setBusy(null); } };
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3"><span className="num">{s.number}</span><Status value={s.status} /></span>} actions={<><Button icon={Printer} busy={busy === 'receipt'} onClick={() => void print('receipt')}>Receipt</Button><Button icon={FileText} busy={busy === 'page'} onClick={() => void print('page')}>Invoice</Button>{left && can('returns.create', s.storeId) && <Button variant="primary" icon={Undo2} onClick={() => setReturning(true)}>Return items</Button>}</>}>
        {dateTime(s.soldAt, store?.timezone)} at {s.storeName}{s.cashierName && `, served by ${s.cashierName}`}</PageHeader>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Items" flush><DataTable label="Items" rows={s.lines} rowKey={(l) => l.id} columns={[
            { key: 'item', header: 'Item', cell: (l) => <><span className="font-semibold">{l.title}</span><span className="block text-xs text-soft">{[l.variantName, l.sku].filter(Boolean).join(', ')}</span></> },
            { key: 'price', header: 'Price', align: 'right', cell: (l) => show(l.unitPrice) },
            { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <>{count(l.quantity)}{Number(l.returnedQty) > 0 && <span className="block text-xs text-soft">{count(l.returnedQty)} returned</span>}</> },
            { key: 'discount', header: 'Discount', align: 'right', cell: (l) => { const d = D(l.lineDiscount).plus(l.orderDiscount); return d.gt(0) ? show(d.toString()) : <span className="text-faint">–</span>; } },
            { key: 'tax', header: 'Tax', align: 'right', cell: (l) => show(l.tax) }, { key: 'total', header: 'Total', align: 'right', cell: (l) => <span className="font-semibold">{show(l.total)}</span> }]} /></Card>
          {s.returns.length > 0 && <Card title="Returns" flush><DataTable label="Returns" rows={s.returns} rowKey={(r) => r.id} columns={[{ key: 'no', header: 'Return', cell: (r) => <Link to={`/returns/${r.id}`} className="num font-semibold hover:underline">{r.number ?? r.requestNo}</Link> }, { key: 'at', header: 'Date', cell: (r) => dateTime(r.createdAt, store?.timezone) }, { key: 'why', header: 'Reason', cell: (r) => r.reason }, { key: 'status', header: 'Status', cell: (r) => <Status value={r.status} /> }, { key: 'total', header: 'Refund', align: 'right', cell: (r) => show(r.total) }]} /></Card>}
        </div>
        <div className="space-y-4">
          <Card title="Total"><Facts items={[['Subtotal', show(s.subtotal)], Number(s.discount) > 0 && ['Discount', `− ${show(s.discount)}`], ['Before tax', show(s.taxable)], [store?.country.taxName ?? 'Tax', show(s.tax)], Number(s.roundOff) !== 0 && ['Rounding', show(s.roundOff)], ['Total', show(s.total), true], Number(s.returnedTotal) > 0 && ['Returned', `− ${show(s.returnedTotal)}`], s.costTotal !== undefined && ['Cost of goods', show(s.costTotal)]]} /></Card>
          <Card title="Payment"><Facts items={[...s.payments.map((p): [string, ReactNode] => [`${tenders.label(p.tenderCode)}${p.reference ? `, ${p.reference}` : ''}`, show(p.amount)]), Number(s.creditAmount) > 0 && ['On account', show(s.creditAmount)], s.pointsEarned > 0 && ['Points earned', count(s.pointsEarned)], s.pointsRedeemed > 0 && ['Points used', count(s.pointsRedeemed)]]} /></Card>
          <Card title="Customer">{s.customer || s.buyer?.name ? <><p className="font-semibold">{s.customer?.name ?? s.buyer?.name}</p>{s.buyer?.address && <p className="text-soft">{s.buyer.address}</p>}{s.buyer?.taxRegNo && <p className="num text-soft">{store?.country.taxId.label}: {s.buyer.taxRegNo}</p>}</> : <p className="text-soft">Walk-in customer</p>}<div className="mt-3 flex flex-wrap gap-2"><Badge>{CHANNEL[s.channel] ?? sentence(s.channel)}</Badge>{s.printCount > 0 && <Badge>Printed {count(s.printCount)} {s.printCount === 1 ? 'time' : 'times'}</Badge>}</div>{s.orderId && <Link to={`/orders/${s.orderId}`} className="mt-3 inline-block font-semibold text-brand-text hover:underline">Open the order</Link>}{s.note && <p className="mt-3 border-t border-line pt-3">{s.note}</p>}</Card>
        </div>
      </div>
      {returning && <ReturnDialog sale={s} onClose={() => setReturning(false)} />}
    </>
  );
}

const CONDITION = [['RESTOCK', 'Back on the shelf'], ['DAMAGED', 'Damaged, keep aside'], ['SCRAP', 'Throw away']] as const;
interface Preview { total: string; refunds: { method: string; kind: string; amount: string }[]; needsApproval: string[] }
/** The server works out every refund. This only collects what came back, why, and how the money returns. */
function ReturnDialog({ sale: s, onClose }: { sale: Sale; onClose: () => void }) {
  const { me } = useSession(), go = useNavigate(), client = useQueryClient(), tenders = useTenders(), store = me.stores.find((x) => x.id === s.storeId)!, open = s.lines.filter((l) => D(l.quantity).gt(l.returnedQty));
  const [qty, setQty] = useState<Record<number, string>>({}), [condition, setCondition] = useState<Record<number, string>>({}), [method, setMethod] = useState(''), [reason, setReason] = useState(''), [approver, setApprover] = useState(noApprover), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [key] = useState(() => crypto.randomUUID()), till = useTill(s.storeId);
  const lines = open.filter((l) => Number(qty[l.id]) > 0).map((l) => ({ saleLineId: l.id, quantity: qty[l.id], condition: condition[l.id] ?? 'RESTOCK' }));
  const q = useQuery({ queryKey: ['return-preview', s.id, lines, method], enabled: lines.length > 0, retry: false, gcTime: 0, placeholderData: keepPreviousData, queryFn: async () => {
    const ask = (amount?: string) => api.post<Preview>(`/sales/${s.id}/returns/preview`, { lines, refunds: method ? [{ method, amount }] : undefined });
    if (!method) return ask();
    const base = await api.post<Preview>(`/sales/${s.id}/returns/preview`, { lines });
    // Cash can round differently from a card, and the server says what the total becomes.
    return ask(base.total).catch((e) => { const total = e instanceof ApiError && e.code === 'REFUND_MISMATCH' && (e.details as { total?: string })?.total; if (total) return ask(total); throw e; });
  } });
  const p = lines.length && !q.error ? q.data : undefined, cash = p?.refunds.some((r) => r.kind === 'CASH');
  async function save() {
    if (!p) return; if (!reason.trim()) return setError('Say why the items came back'); setBusy(true); setError(null);
    try {
      const r = await api.post<{ id: number; status: string }>(`/sales/${s.id}/returns`, { lines, reason: reason.trim(), refunds: method ? p.refunds.map(({ method: m, amount }) => ({ method: m, amount })) : undefined, terminalId: cash ? till.till?.id : null, approval: approver.userId && approver.pin ? { userId: Number(approver.userId), pin: approver.pin } : undefined }, key);
      for (const k of ['sales', 'returns', 'dashboard', 'stock']) void client.invalidateQueries({ queryKey: [k] }); toast(r.status === 'PENDING' ? 'Return sent for approval' : 'Return completed'); void go(`/returns/${r.id}`);
    } catch (e) { setError(errorText(e)); setApprover((a) => ({ ...a, pin: '' })); } finally { setBusy(false); }
  }
  return (
    <Dialog open size="lg" title={`Return from ${s.number}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!p || q.isPlaceholderData} onClick={() => void save()}>{p?.needsApproval.length && !approver.pin ? 'Send for approval' : `Refund ${p ? money(p.total, s.currency) : ''}`}</Button></>}>
      <ul className="divide-y divide-line">{open.map((l) => { const max = D(l.quantity).minus(l.returnedQty); return (
        <li key={l.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0"><div className="min-w-48 flex-1"><p className="font-semibold">{l.title}{l.variantName && <span className="font-normal text-soft">, {l.variantName}</span>}</p><p className="num text-xs text-soft">{count(max)} can come back, {money(l.unitPrice, s.currency)} each{l.returnUntil && `, until ${dayLabel(l.returnUntil)}`}</p></div>
          <Picker label={`Condition of ${l.title}`} value={condition[l.id] ?? 'RESTOCK'} onChange={(e) => setCondition({ ...condition, [l.id]: e.target.value })}>{CONDITION.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Picker>
          <div className="flex items-center gap-1.5"><input aria-label={`Quantity of ${l.title} to return`} inputMode="decimal" placeholder="0" value={qty[l.id] ?? ''} onChange={(e) => { setQty({ ...qty, [l.id]: e.target.value }); setError(null); }} className="field num w-20 text-right" /><Button size="sm" variant="quiet" onClick={() => setQty({ ...qty, [l.id]: max.toString() })}>All</Button></div></li>); })}</ul>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <TextArea label="Reason" value={reason} maxLength={300} onChange={(e) => { setReason(e.target.value); setError(null); }} />
        <div className="space-y-4"><Select label="Refund to" value={method} onChange={(e) => setMethod(e.target.value)}><option value="">The way it was paid</option>{store.country.tenders.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}{s.customer && <option value="CREDIT">Customer account</option>}</Select>{cash && <TillField till={till} />}</div>
      </div>
      {p && <div className="mt-5 rounded-lg bg-brand-soft px-4 py-3 text-brand-text"><div className="flex items-baseline justify-between"><span className="font-semibold">Refund</span><span className="num text-2xl font-semibold">{money(p.total, s.currency)}</span></div><p className="num text-right">{p.refunds.map((r) => `${tenders.label(r.method)} ${money(r.amount, s.currency)}`).join(', ')}</p></div>}
      <div className="mt-5 space-y-4 empty:hidden">{p && <ApprovalFields reasons={p.needsApproval} perm="returns.approve" storeId={s.storeId} value={approver} onChange={setApprover} />}{(error || (lines.length > 0 && q.error)) && <Alert tone="bad">{error ?? errorText(q.error)}</Alert>}</div>
    </Dialog>
  );
}
