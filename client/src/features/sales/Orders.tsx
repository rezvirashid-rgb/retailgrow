import { D } from '@rf/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useSession, type Store } from '@/app/session';
import { DataTable } from '@/components/data-table';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { Back, Facts, Load, Timeline, type Step } from '@/components/record';
import { Alert, Badge, Button, Card, Empty, Form, Input, LinkButton, PageHeader, Select, Status, TextArea, errorText } from '@/components/ui';
import { TillField, useTill } from '@/features/pos/till';
import { api } from '@/services/api';
import { count, dateTime, dayLabel, money } from '@/utils/format';
import { CHANNEL, useTenders } from './Sales';

interface Row { id: number; number: string; status: string; channel: string; fulfilment: 'PICKUP' | 'DELIVERY'; storeId: number; storeName: string; customerName: string | null; currencyCode: string; total: string; paidTotal: string; paymentStatus: string; promisedAt: string | null; holdUntil: string | null; createdAt: string; saleId: number | null }
export function OrdersList() {
  const { currency, me, can } = useSession();
  return <ListPage<Row> title="Orders" path="/orders" csv search="Order, customer or phone" open={(r) => `/orders/${r.id}`} actions={can('pos.sell') && can('orders.write') && <LinkButton to="/pos" variant="primary">New order</LinkButton>} note="Goods reserved for a customer to collect, or to be delivered."
    filters={[{ name: 'status', label: 'Status', all: 'Any status', options: [['CONFIRMED', 'Confirmed'], ['PACKED', 'Packed'], ['SHIPPED', 'Shipped'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled']] }, { name: 'channel', label: 'Channel', all: 'Any channel', options: [['STORE', 'Store'], ['API', 'Online']] }, { name: 'from', label: 'From', day: true }, { name: 'to', label: 'To', day: true }]}
    empty={<Empty icon={ClipboardList} title="No orders yet">Ring up the items at the till, add the customer, and choose “Save as order”.</Empty>}
    columns={[
      { key: 'number', header: 'Order', sort: 'number', cell: (r) => <Link to={`/orders/${r.id}`} className="num font-semibold hover:underline">{r.number}</Link> }, { key: 'at', header: 'Placed', sort: 'createdAt', cell: (r) => <span className="whitespace-nowrap">{dateTime(r.createdAt, me.stores.find((s) => s.id === r.storeId)?.timezone)}</span> },
      { key: 'customer', header: 'Customer', cell: (r) => r.customerName ?? '–' }, { key: 'store', header: 'Store', cell: (r) => <>{r.storeName}<span className="block text-xs text-faint">{r.fulfilment === 'DELIVERY' ? 'Delivery' : 'Pickup'}{r.promisedAt && `, ${dayLabel(r.promisedAt)}`}</span></> },
      { key: 'status', header: 'Status', sort: 'status', cell: (r) => <Status value={r.status} /> }, { key: 'paid', header: 'Payment', cell: (r) => <Status value={r.paymentStatus} /> }, { key: 'total', header: 'Total', align: 'right', sort: 'total', cell: (r) => <span className="font-semibold">{money(r.total, currency(r.currencyCode))}</span> }]} />;
}
interface Order extends Row { paymentClaim?: { method: string; reference: string } | null; contactName: string | null; contactPhone: string | null; address: string | null; courier: string | null; trackingNo: string | null; note: string | null; subtotal: string; discount: string; tax: string; customer: { id: number; name: string; phone: string | null } | null; lines: { id: number; title: string; variantName: string | null; sku: string; quantity: string; unitPrice: string; total: string }[]; payments: { id: number; tenderCode: string; amount: string; reference: string | null; at: string }[]; history: Step[] }
type Act = 'pay' | 'pack' | 'ship' | 'complete' | 'cancel';
const ACT: Record<Act, { title: string; button: string; text: string }> = {
  pay: { title: 'Take a payment', button: 'Record payment', text: '' }, pack: { title: 'Mark as packed', button: 'Mark as packed', text: 'The goods are ready to go out or be collected.' }, ship: { title: 'Send this order', button: 'Mark as shipped', text: 'This issues the invoice and takes the goods out of stock.' },
  complete: { title: 'Complete this order', button: 'Complete order', text: 'The customer has the goods.' }, cancel: { title: 'Cancel this order', button: 'Cancel order', text: 'The reserved goods go back on sale. Any deposit is refunded.' } };
export function OrderDetail() {
  const { id } = useParams(), q = useQuery({ queryKey: ['orders', 'one', id], queryFn: () => api.get<Order>(`/orders/${id}`) });
  return <><Back to="/orders">Orders</Back><Load query={q}>{(o) => <OrderView order={o} />}</Load></>;
}
function OrderView({ order: o }: { order: Order }) {
  const { can, me } = useSession(), tenders = useTenders(), store = me.stores.find((s) => s.id === o.storeId)!, fmt = store.country.currency, show = (v: Parameters<typeof money>[0]) => money(v, fmt), [act, setAct] = useState<Act | null>(null), due = D(o.total).minus(o.paidTotal), live = !['COMPLETED', 'CANCELLED'].includes(o.status), write = can('orders.write', o.storeId), delivery = o.fulfilment === 'DELIVERY';
  const next: Act | null = !live ? null : delivery ? (o.status === 'SHIPPED' ? 'complete' : 'ship') : 'complete';
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3"><span className="num">{o.number}</span><Status value={o.status} /></span>} actions={write && <>{live && o.status !== 'SHIPPED' && <Button variant="quiet" onClick={() => setAct('cancel')}>Cancel order</Button>}{o.status !== 'CANCELLED' && due.gt(0) && <Button onClick={() => setAct('pay')}>Take a payment</Button>}{o.status === 'CONFIRMED' && <Button onClick={() => setAct('pack')}>Mark as packed</Button>}{next && <Button variant="primary" onClick={() => setAct(next)}>{ACT[next].button}</Button>}</>}>Placed {dateTime(o.createdAt, store.timezone)} at {store.name}</PageHeader>
      {o.paymentClaim && due.gt(0) && o.status !== 'CANCELLED' && <Claim order={o} label={tenders.label(o.paymentClaim.method)} write={write} />}
      {o.status === 'CONFIRMED' && Number(o.paidTotal) === 0 && o.holdUntil && <div className="mb-4"><Alert>These goods are held until {dateTime(o.holdUntil, store.timezone)}. Take a payment to keep them longer.</Alert></div>}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2"><Card title="Items" flush><DataTable label="Items" rows={o.lines} rowKey={(l) => l.id} columns={[{ key: 'item', header: 'Item', cell: (l) => <><span className="font-semibold">{l.title}</span><span className="block text-xs text-soft">{[l.variantName, l.sku].filter(Boolean).join(', ')}</span></> }, { key: 'price', header: 'Price', align: 'right', cell: (l) => show(l.unitPrice) }, { key: 'qty', header: 'Qty', align: 'right', cell: (l) => count(l.quantity) }, { key: 'total', header: 'Total', align: 'right', cell: (l) => <span className="font-semibold">{show(l.total)}</span> }]} /></Card>
          <Card title={delivery ? 'Delivery' : 'Pickup'}><Facts items={[['Contact', [o.contactName, o.contactPhone].filter(Boolean).join(', ') || '–'], delivery && ['Address', o.address], ['Promised for', o.promisedAt ? dayLabel(o.promisedAt, { day: 'numeric', month: 'long', year: 'numeric' }) : 'No date given'], o.courier && ['Courier', o.courier], o.trackingNo && ['Tracking number', o.trackingNo], o.note && ['Note', o.note]]} /></Card></div>
        <div className="space-y-4"><Card title="Payment"><Facts items={[['Subtotal', show(o.subtotal)], Number(o.discount) > 0 && ['Discount', `− ${show(o.discount)}`], [store.country.taxName, show(o.tax)], ['Total', show(o.total), true], ...o.payments.map((p): [string, ReactNode] => [`${tenders.label(p.tenderCode)}, ${dateTime(p.at, store.timezone)}`, show(p.amount)]), due.gt(0) && ['Still to pay', show(due), true]]} /></Card>
          <PaymentLinks order={o} due={due.toFixed(fmt.decimals)} live={live} write={write} store={store} />
          <Card title="Customer"><p className="font-semibold">{o.customer?.name}</p><p className="num text-soft">{o.customer?.phone}</p><div className="mt-3"><Badge>{CHANNEL[o.channel] ?? o.channel}</Badge></div>{o.saleId && <Link to={`/sales/${o.saleId}`} className="mt-3 inline-block font-semibold text-brand-text hover:underline">Open the invoice</Link>}</Card>
          <Card title="History"><Timeline steps={o.history} timezone={store.timezone} /></Card></div>
      </div>
      {act && <ActDialog order={o} act={act} store={store} onClose={() => setAct(null)} />}
    </>
  );
}
/** A shopper says they paid from their own app. It counts only once someone has seen the money. */
function Claim({ order: o, label, write }: { order: Order; label: string; write: boolean }) {
  const client = useQueryClient(), [busy, setBusy] = useState(false);
  const say = async (found: boolean) => { setBusy(true); try { await api.post(`/online/orders/${o.id}/claim`, { found }); for (const k of ['orders', 'dashboard']) await client.invalidateQueries({ queryKey: [k] }); toast(found ? 'Payment recorded' : 'The customer has been told'); } catch (e) { toast(errorText(e), true); } setBusy(false); };
  return <div className="mb-4"><Alert tone="warn" title={`Check a ${label} payment`} action={write && <div className="flex gap-2"><Button size="sm" variant="primary" busy={busy} onClick={() => void say(true)}>Money arrived</Button><Button size="sm" disabled={busy} onClick={() => void say(false)}>Not found</Button></div>}>The customer gave transaction ID <strong className="num">{o.paymentClaim!.reference}</strong>. Look for it in your {label} account.</Alert></div>;
}
interface Link_ { id: number; provider: string; amount: string; status: string; url: string; expiresAt: string; createdAt: string; error?: string | null }
/** Links a customer can pay from their phone. Shown once a payment provider is connected, or links exist. */
function PaymentLinks({ order: o, due, live, write, store }: { order: Order; due: string; live: boolean; write: boolean; store: Store }) {
  const client = useQueryClient(), fmt = store.country.currency, q = useQuery({ queryKey: ['orders', 'links', o.id], queryFn: () => api.get<Link_[]>(`/orders/${o.id}/payment-requests`) }), ps = useQuery({ queryKey: ['payment-providers'], queryFn: () => api.get<{ id: number; name: string }[]>('/payment-providers'), enabled: write }), [add, setAdd] = useState(false), done = () => { for (const k of ['orders', 'finance', 'dashboard']) void client.invalidateQueries({ queryKey: [k] }); };
  if (!q.data?.length && !ps.data?.length) return null; const can = write && live && Number(due) > 0 && !!ps.data?.length;
  return <Card title="Payment links" actions={can && <Button size="sm" onClick={() => setAdd(true)}>New link</Button>}>{q.data?.length ? <ul className="divide-y divide-line">{q.data.map((r) => <li key={r.id} className="py-2.5 first:pt-0 last:pb-0"><div className="flex items-center gap-2"><span className="num font-semibold">{money(r.amount, fmt)}</span><Status value={r.status} /></div>{r.error && <p className="mt-1 text-xs text-bad-text">{r.error}</p>}{r.status === 'PENDING' && <><p className="mt-0.5 text-xs text-soft">Open until {dateTime(r.expiresAt, store.timezone)}</p><div className="mt-2 flex gap-2"><Button size="sm" onClick={() => void navigator.clipboard.writeText(r.url).then(() => toast('Link copied'))}>Copy link</Button>{write && <Button size="sm" variant="quiet" onClick={async () => { try { const x = await api.post<{ status: string }>(`/orders/${o.id}/payment-requests/${r.id}/check`); toast(x.status === 'PAID' ? 'The payment arrived' : 'Not paid yet'); done(); } catch (e) { toast(errorText(e), true); } }}>Check now</Button>}</div></>}</li>)}</ul> : <p className="text-soft">Send a link so the customer can pay online.</p>}
    {add && <Dialog open size="sm" title="New payment link" onClose={() => setAdd(false)}><Form onSubmit={async (v) => { await api.post(`/orders/${o.id}/payment-requests`, { integrationId: Number(v.integrationId), amount: v.amount.trim() || undefined }); toast('Payment link made'); done(); setAdd(false); }}>{(busy) => <><Select label="Pay with" name="integrationId">{ps.data!.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select><Input label={`Amount (${fmt.code})`} name="amount" inputMode="decimal" defaultValue={due} /><Button type="submit" variant="primary" busy={busy} className="w-full">Make link</Button></>}</Form></Dialog>}</Card>;
}
function ActDialog({ order: o, act, store, onClose }: { order: Order; act: Act; store: Store; onClose: () => void }) {
  const client = useQueryClient(), till = useTill(o.storeId), due = D(o.total).minus(o.paidTotal), fmt = store.country.currency, collect = act === 'pay' || (act === 'complete' && due.gt(0)), [method, setMethod] = useState(store.country.tenders[0].code), [key] = useState(() => crypto.randomUUID()), cash = store.country.tenders.find((t) => t.code === method)?.kind === 'CASH';
  return (
    <Dialog open size="sm" title={ACT[act].title} onClose={onClose}><Form onSubmit={async (v) => {
      const payments = collect && Number(v.amount) > 0 ? [{ method, amount: v.amount.trim(), reference: v.reference?.trim() || null }] : undefined, terminalId = payments && cash ? till.till?.id ?? null : null;
      if (act === 'pay') await api.post(`/orders/${o.id}/payments`, { payments, terminalId }, key); else await api.post(`/orders/${o.id}/actions`, { action: act, payments, terminalId, courier: v.courier || null, trackingNo: v.trackingNo || null, note: v.note || null });
      for (const k of ['orders', 'sales', 'dashboard', 'stock', 'pos-items']) void client.invalidateQueries({ queryKey: [k] }); toast({ pay: 'Payment recorded', pack: 'Order packed', ship: 'Order shipped', complete: 'Order completed', cancel: 'Order cancelled' }[act]); onClose();
    }}>{(busy) => <>
      {ACT[act].text && <p>{ACT[act].text}</p>}
      {collect && <><p className="text-soft">Still to pay: <strong className="num text-text">{money(due, fmt)}</strong></p><Select label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)}>{store.country.tenders.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</Select><Input label={`Amount (${fmt.code})`} name="amount" inputMode="decimal" autoFocus defaultValue={due.toFixed(fmt.decimals)} />{cash ? <TillField till={till} /> : <Input label="Reference" name="reference" optional maxLength={120} />}</>}
      {act === 'ship' && <><Input label="Courier" name="courier" optional maxLength={80} /><Input label="Tracking number" name="trackingNo" optional maxLength={80} /></>}
      {act !== 'pay' && <TextArea label="Note" name="note" optional maxLength={300} />}
      <Button type="submit" variant={act === 'cancel' ? 'danger' : 'primary'} busy={busy} className="w-full">{ACT[act].button}</Button></>}</Form></Dialog>
  );
}
