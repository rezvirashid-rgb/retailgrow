import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudOff } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/session';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { Facts, Load, type Fact } from '@/components/record';
import { Alert, Badge, Button, Empty, errorText, Form, TextArea } from '@/components/ui';
import { api } from '@/services/api';
import { count, dateTime, money } from '@/utils/format';

interface Row { id: number; storeId: number; storeName: string; terminalName: string | null; saleId: number | null; number: string; type: string; detail: any; status: string; note: string | null; resolvedByName: string | null; resolvedAt: string | null; createdAt: string; currencyCode: string; total: string | null; soldAt: string | null; cashierName: string | null }
type One = Row & { payload: { items: { quantity: string; unitPrice: string; variantId: number }[]; payments: { method: string; amount: string }[] } | null };
type Show = (v: string) => string;
/** What each kind means and what a manager can do about it. */
const KINDS: Record<string, { label: string; tone?: 'bad' | 'warn'; why: (d: any, show: Show, when: (iso: string) => string) => string; todo: string }> = {
  REJECTED: { label: 'Not recorded', tone: 'bad', why: (d) => d.reason, todo: 'Put the cause right, then try again. The customer has the goods, so this sale has to be recorded.' },
  NEGATIVE_STOCK: { label: 'Sold more than in stock', why: (d) => d.items.map((i: any) => `${i.title} went to ${count(i.available)}`).join('. '), todo: 'Count the shelf, then adjust the stock or receive the missing delivery.' },
  PRICE: { label: 'Old price', why: (d, show) => d.items.map((i: any) => `${i.title} was sold at ${show(i.sold)} and the price is ${show(i.list)}`).join('. '), todo: 'The customer paid the price on the till. Nothing else changes.' },
  DISCOUNT: { label: 'Discount over the limit', why: (d) => `${count(d.percent)}% was given and this cashier may give ${count(d.limit)}%.`, todo: 'Ask the cashier about it.' },
  OFFER: { label: 'Offer had ended', why: (d) => d.offers.map((o: any) => `${o.code ?? 'An offer'}: ${o.reason}`).join('. '), todo: 'The customer kept the offer. Nothing else changes.' },
  TOTAL: { label: 'Total differs', why: (d, show) => `The till charged ${show(d.charged)} and the server worked out ${show(d.expected)}.`, todo: 'The amount the customer paid was recorded. Check that the till has today’s prices.' },
  UNDERPAID: { label: 'Paid too little', why: (d, show) => `${show(d.short)} is missing.`, todo: 'Collect it from the customer, or write it off.' },
  NUMBER_GAP: { label: 'Missing invoice numbers', why: (d) => `Numbers ${d.from === d.to ? d.from : `${d.from} to ${d.to}`} of series ${d.series} have not arrived.`, todo: 'Open the till that made them so that it can send its sales. If the device is lost, write down why.' },
  SHIFT_CLOSED: { label: 'Till was already closed', why: (d, _s, when) => `The shift was closed at ${when(d.closedAt)}, before this sale arrived.`, todo: 'The cash count of that shift did not include this sale.' },
  CLOCK: { label: 'Wrong time on the till', why: (d, _s, when) => `The till said ${when(d.till)}. The sale arrived at ${when(d.received)}.`, todo: 'Correct the date and time on that device.' },
  RENUMBERED: { label: 'Two numbers for one sale', why: (d) => `The receipt says ${d.printed}. The sale was already saved as ${d.recorded}.`, todo: 'It was recorded once. Keep this note in case the customer brings the receipt back.' },
};
const kind = (t: string) => KINDS[t] ?? { label: t, why: () => '', todo: '' };
export function OfflineSales() {
  const { me, currency } = useSession(), client = useQueryClient(), [open, setOpen] = useState<Row | null>(null), one = useQuery({ queryKey: ['sync-exceptions', 'one', open?.id], queryFn: () => api.get<One>(`/sync-exceptions/${open!.id}`), enabled: !!open }), [busy, setBusy] = useState(false);
  const zone = (r: Row) => me.stores.find((s) => s.id === r.storeId)?.timezone, done = (text: string) => { toast(text); setOpen(null); void client.invalidateQueries({ queryKey: ['sync-exceptions'] }); };
  const retry = async (id: number) => { setBusy(true); try { await api.post(`/sync-exceptions/${id}/retry`); done('Sale recorded'); } catch (e) { toast(errorText(e), true); } finally { setBusy(false); } };
  return <><ListPage<Row> title="Offline sales to check" path="/sync-exceptions" search="Invoice number" onOpen={setOpen} note="Every sale made without a connection is recorded. The ones here had something unusual about them." filters={[{ name: 'status', label: 'Status', all: 'Any status', options: [['OPEN', 'To check'], ['RESOLVED', 'Dealt with']] }, { name: 'type', label: 'Reason', all: 'Any reason', options: Object.entries(KINDS).map(([k, v]) => [k, v.label]) }]}
    empty={<Empty icon={CloudOff} title="Nothing to check">Sales made offline and sent without a problem are in the sales list.</Empty>}
    columns={[{ key: 'n', header: 'Invoice', sort: 'number', cell: (r) => <><span className="font-semibold">{r.number}</span><span className="block text-xs text-soft">{r.storeName}{r.terminalName && `, ${r.terminalName}`}</span></> }, { key: 't', header: 'Reason', sort: 'type', cell: (r) => <Badge tone={kind(r.type).tone ?? 'warn'} dot>{kind(r.type).label}</Badge> }, { key: 'w', header: 'Sold', sort: 'createdAt', cell: (r) => <>{dateTime(r.soldAt ?? r.detail?.soldAt ?? r.createdAt, zone(r))}<span className="block text-xs text-soft">{r.cashierName}</span></> },
      { key: 's', header: 'Status', cell: (r) => (r.status === 'OPEN' ? <Badge tone="warn" dot>To check</Badge> : <Badge tone="good" dot>Dealt with</Badge>) }, { key: 'm', header: 'Total', align: 'right', cell: (r) => { const v = r.total ?? r.detail?.total; return v ? money(v, currency(r.currencyCode)) : '–'; } }]} />
    {open && <Dialog open side title={open.number} onClose={() => setOpen(null)}><Load query={one}>{(x) => { const k = kind(x.type), show: Show = (v) => money(v, currency(open.currencyCode)), when = (iso: string) => dateTime(iso, zone(open)), sum = open.total ?? x.detail?.total, facts: Fact[] = [['Store', open.storeName], open.terminalName && ['Till', open.terminalName], ['Sold', when(open.soldAt ?? x.detail?.soldAt ?? open.createdAt)], ['Arrived', when(open.createdAt)], open.cashierName && ['Cashier', open.cashierName], sum && ['Total', show(sum), true]];
      return <div className="space-y-5"><Alert tone={k.tone ?? 'warn'} title={k.label}>{k.why(x.detail ?? {}, show, when)}</Alert><p>{k.todo}</p><Facts items={facts} />
        {open.saleId && <Link to={`/sales/${open.saleId}`} className="inline-block font-semibold text-brand-text underline-offset-4 hover:underline">Open the sale</Link>}
        {x.status !== 'OPEN' ? <div className="border-t border-line pt-4"><p className="font-semibold">{x.note}</p><p className="text-xs text-soft">{x.resolvedByName}{x.resolvedAt && `, ${when(x.resolvedAt)}`}</p></div>
          : <>{x.type === 'REJECTED' && <Button variant="primary" busy={busy} onClick={() => void retry(x.id)}>Try to record it again</Button>}
            <Form className="border-t border-line pt-4" onSubmit={async (v) => { if (!v.note.trim()) throw new Error('Write what you did, so others can see it later'); await api.post(`/sync-exceptions/${x.id}/resolve`, { note: v.note.trim() }); done('Marked as dealt with'); }}>{(b) => <><TextArea label="What did you do?" name="note" rows={3} maxLength={500} /><Button type="submit" variant={x.type === 'REJECTED' ? 'secondary' : 'primary'} busy={b}>Mark as dealt with</Button></>}</Form></>}</div>; }}</Load></Dialog>}</>;
}
