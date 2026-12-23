import { D } from '@rf/shared';
import { useQuery } from '@tanstack/react-query';
import { Printer, Wallet } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useSession } from '@/app/session';
import { ListPage } from '@/components/list-page';
import { printNode } from '@/components/invoice';
import { Back, Facts, Load, type Fact } from '@/components/record';
import { Badge, Button, Card, Empty, PageHeader, Status } from '@/components/ui';
import { api } from '@/services/api';
import { count, dateTime, money } from '@/utils/format';
import { useTenders } from './Sales';

interface Row { id: number; storeId: number; storeName: string; terminalCode: string; userName: string; status: string; openedAt: string; closedAt: string | null; openingCash: string; expectedCash: string | null; countedCash: string | null; variance: string | null; note: string | null; currencyCode: string }
const Variance = ({ v, show }: { v: string | null; show: (v: Parameters<typeof money>[0]) => string }) => (v === null ? <span className="text-faint">–</span> : D(v).isZero() ? <Badge tone="good" dot>Matches</Badge> : <Badge tone="warn" dot>{show(D(v).abs())} {D(v).gt(0) ? 'over' : 'short'}</Badge>);
export function ShiftsList() {
  const { currency, me } = useSession(), zone = (id: number) => me.stores.find((s) => s.id === id)?.timezone;
  return <ListPage<Row> title="Shifts" path="/shifts" csv open={(r) => `/shifts/${r.id}`} note="Every time a till was opened and closed, and whether the cash matched." filters={[{ name: 'status', label: 'Status', all: 'Open and closed', options: [['OPEN', 'Open'], ['CLOSED', 'Closed']] }]} empty={<Empty icon={Wallet} title="No shifts yet">A shift starts when someone opens a till.</Empty>}
    columns={[{ key: 'opened', header: 'Opened', sort: 'openedAt', cell: (r) => <Link to={`/shifts/${r.id}`} className="font-semibold whitespace-nowrap hover:underline">{dateTime(r.openedAt, zone(r.storeId))}</Link> }, { key: 'till', header: 'Till', cell: (r) => `${r.storeName}, ${r.terminalCode}` }, { key: 'who', header: 'Cashier', sort: 'userName', cell: (r) => r.userName }, { key: 'closed', header: 'Closed', sort: 'closedAt', cell: (r) => (r.closedAt ? dateTime(r.closedAt, zone(r.storeId)) : <Status value="OPEN" />) },
      { key: 'expected', header: 'Expected', align: 'right', cell: (r) => (r.expectedCash ? money(r.expectedCash, currency(r.currencyCode)) : '–') }, { key: 'counted', header: 'Counted', align: 'right', cell: (r) => (r.countedCash ? money(r.countedCash, currency(r.currencyCode)) : '–') }, { key: 'variance', header: 'Difference', align: 'right', sort: 'variance', cell: (r) => <Variance v={r.variance} show={(v) => money(v, currency(r.currencyCode))} /> }]} />;
}
interface Sum { tenderCode: string; kind: string; amount: string; count: number }
interface Report extends Row { terminalId: number; report: { payments: Sum[]; refunds: Sum[]; movements: { id: number; type: string; amount: string; reason: string; actorName: string | null; at: string }[]; sales: { count: number; subtotal?: string; discount?: string; tax?: string; total?: string; credit?: string; firstNumber?: string | null; lastNumber?: string | null }; returns: { count: number; total: string } } }
const MOVE: Record<string, string> = { PAY_IN: 'Cash added', PAY_OUT: 'Paid out', BANK_DROP: 'To the bank' };
/** X report while the till is open, Z report once it is closed. */
export function ShiftDetail() {
  const { id } = useParams(), { me } = useSession(), tenders = useTenders(), q = useQuery({ queryKey: ['shifts', 'one', id], queryFn: () => api.get<Report>(`/shifts/${id}`) });
  return <><Back to="/shifts">Shifts</Back><Load query={q}>{(s) => {
    const store = me.stores.find((x) => x.id === s.storeId)!, show = (v: Parameters<typeof money>[0]) => money(v, store.country.currency), r = s.report, name = s.status === 'OPEN' ? 'X report' : 'Z report';
    const sales: Fact[] = [['Sales', count(r.sales.count)], r.sales.subtotal !== undefined && ['Before discounts', show(r.sales.subtotal)], r.sales.discount !== undefined && ['Discounts', `− ${show(r.sales.discount)}`], r.sales.tax !== undefined && [store.country.taxName, show(r.sales.tax)], r.sales.total !== undefined && ['Total sales', show(r.sales.total), true], ['Returns', `${count(r.returns.count)}, ${show(r.returns.total)}`], r.sales.firstNumber && ['First invoice', r.sales.firstNumber], r.sales.lastNumber && ['Last invoice', r.sales.lastNumber]];
    const taken: Fact[] = [...r.payments.map((p): Fact => [`${tenders.label(p.tenderCode)}, ${count(p.count)}`, show(p.amount)]), ...r.refunds.map((p): Fact => [`${tenders.label(p.tenderCode)} refunds, ${count(p.count)}`, `− ${show(p.amount)}`])];
    const drawer: Fact[] = [['Opening cash', show(s.openingCash)], ...r.movements.map((m): Fact => [`${MOVE[m.type] ?? m.type}: ${m.reason}`, `${m.type === 'PAY_IN' ? '' : '− '}${show(m.amount)}`]), s.expectedCash && ['Expected', show(s.expectedCash), true], s.countedCash && ['Counted', show(s.countedCash)], s.variance && ['Difference', show(s.variance)]];
    return <>
      <PageHeader title={<span className="flex items-center gap-3">{name}<Status value={s.status} /></span>} actions={<Button icon={Printer} onClick={() => printNode(<div className="w-[72mm] p-1 font-sans text-[11px] text-black"><p className="text-center text-[14px] font-bold">{store.name}</p><p className="mb-2 text-center">{name}, till {s.terminalCode ?? ''}</p><p>{s.userName}</p><p>{dateTime(s.openedAt, store.timezone)}{s.closedAt && ` to ${dateTime(s.closedAt, store.timezone)}`}</p>{[sales, taken, drawer].map((f, i) => <Facts key={i} items={f} className="mt-2 space-y-0.5 border-t border-dashed border-black pt-2" />)}</div>, 'receipt')}>Print</Button>}>{s.userName} at {store.name}, {dateTime(s.openedAt, store.timezone)}{s.closedAt ? ` to ${dateTime(s.closedAt, store.timezone)}` : ', still open'}</PageHeader>
      <div className="grid items-start gap-4 lg:grid-cols-3"><Card title="Sales"><Facts items={sales} /></Card><Card title="Money taken">{taken.length ? <Facts items={taken} /> : <p className="text-soft">Nothing yet.</p>}</Card><Card title="Cash drawer"><Facts items={drawer} />{s.note && <p className="mt-4 border-t border-line pt-3">{s.note}</p>}</Card></div></>;
  }}</Load></>;
}
