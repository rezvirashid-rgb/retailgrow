import { addDays, businessDate, D } from '@rf/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CircleCheckBig, Receipt } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useSession } from '@/app/session';
import { Weave } from '@/components/brand';
import { Bars, ChartCard, Delta, Legend, Metric, Shares, Trend } from '@/components/charts';
import { DataTable } from '@/components/data-table';
import { Alert, Badge, Card, Empty, Failed, PageHeader, Picker, Segments, Skeleton, Status } from '@/components/ui';
import { api } from '@/services/api';
import { count, dateTime, dayLabel, money, moneyAxis, moneyRound, moneyShort, percent } from '@/utils/format';

interface Sums { currencyCode: string; orders: number; units: string; net: string; total: string; returns: string; returnCount: number; averageOrder: string | null; profit?: string; marginPct?: string | null }
interface Ranked { refId: number; label: string; currencyCode: string; units: string; net: string; marginPct?: string | null }
interface Data {
  period: { from: string; to: string }; waiting: Record<string, number>;
  stock: { currencyCode: string; items: number; units: string; outOfStock: number; lowStock: number; value?: string }[] | null;
  sales: null | { totals: (Sums & { previous: Sums | null; changePct: Record<'total' | 'orders' | 'averageOrder', string | null> })[]; combined: { currency: string; total?: string; missing: string[] } | null; byDay: (Sums & { label: string })[]; previousByDay: (Sums & { label: string })[]; byCategory: Ranked[]; topProducts: Ranked[];
    tenders: { tenderCode: string; currencyCode: string; payments: number; amount: string; refunded: string }[]; recent: { id: number; storeId: number; number: string; soldAt: string; currencyCode: string; total: string; status: string; cashierName: string; customerName: string | null }[] };
}
const PERIODS = { today: ['Today', 1], '7': ['Last 7 days', 7], '30': ['Last 30 days', 30], '90': ['Last 90 days', 90], month: ['This month', 0] } as const;
const WAITING: Record<string, [one: string, many: string]> = { breachedComplaints: ['complaint past its deadline', 'complaints past their deadline'], returns: ['return to approve', 'returns to approve'], expenses: ['expense to approve', 'expenses to approve'], purchaseOrders: ['purchase order to approve', 'purchase orders to approve'], supplierInvoices: ['supplier invoice on hold', 'supplier invoices on hold'], orders: ['order to pack or send', 'orders to pack or send'], complaints: ['open complaint', 'open complaints'], followUps: ['follow-up due from you', 'follow-ups due from you'], openShifts: ['till shift open', 'till shifts open'] };
/** Where each waiting item is dealt with. */
const WAITING_AT: Record<string, string> = { returns: '/returns?status=PENDING', orders: '/orders', complaints: '/complaints?view=open', breachedComplaints: '/complaints?view=breached', followUps: '/follow-ups', expenses: '/expenses?status=PENDING', purchaseOrders: '/purchase-orders?status=PENDING', supplierInvoices: '/supplier-invoices?status=HELD', openShifts: '/shifts?status=OPEN' };
/** Colour belongs to the payment method, not to its rank, so it stays the same when the period or store changes. */
const TENDER_COLOR: Record<string, string> = { CASH: 'var(--series-1)', CARD: 'var(--series-3)', BKASH: 'var(--series-5)', NAGAD: 'var(--series-2)', ESEWA: 'var(--series-7)', KHALTI: 'var(--series-8)', FONEPAY: 'var(--series-5)', SSLCOMMERZ: 'var(--series-6)' };

export function Dashboard() {
  const { me, store, storeId, currency, can } = useSession(), go = useNavigate(), [period, setPeriod] = useState<keyof typeof PERIODS>('30'), [code, setCode] = useState('');
  const to = businessDate(new Date(), store.timezone), from = period === 'month' ? `${to.slice(0, 8)}01` : addDays(to, 1 - PERIODS[period][1]);
  const q = useQuery({ queryKey: ['dashboard', from, to, storeId], queryFn: ({ signal }) => api.get<Data>('/dashboard', { from, to, storeId }, signal), placeholderData: keepPreviousData, refetchInterval: 120_000 });
  const d = q.data, codes = [...new Set([...(d?.sales?.totals ?? []), ...(d?.stock ?? [])].map((t) => t.currencyCode))], cur = codes.includes(code) ? code : codes.includes(store.currencyCode) ? store.currencyCode : codes[0] ?? store.currencyCode, fmt = currency(cur);
  const mine = <T extends { currencyCode: string }>(rows: T[] | undefined | null) => (rows ?? []).filter((r) => r.currencyCode === cur);
  const days = useMemo(() => {
    if (!d?.sales) return [];
    const n = Math.round((Date.parse(d.period.to) - Date.parse(d.period.from)) / 864e5) + 1, by = (rows: (Sums & { label: string })[]) => new Map(rows.filter((r) => r.currencyCode === cur).map((r) => [r.label.slice(0, 10), Number(r.total)])), now = by(d.sales.byDay), then = by(d.sales.previousByDay);
    return Array.from({ length: n }, (_, i) => { const label = addDays(d.period.from, i); return { label, value: now.get(label) ?? 0, before: then.size ? then.get(addDays(label, -n)) ?? 0 : null }; });
  }, [d, cur]);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: store.timezone }).format(new Date())), hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const t = mine(d?.sales?.totals)[0], stock = mine(d?.stock)[0], tenders = mine(d?.sales?.tenders), waiting = Object.entries(d?.waiting ?? {}).filter(([k, n]) => n > 0 && WAITING[k]);
  const label = (c: string) => me.stores.flatMap((s) => s.country.tenders).find((x) => x.code === c)?.label ?? c, combined = d?.sales?.combined;
  return (
    <>
      <PageHeader title={`${hello}, ${me.user.name.split(' ')[0]}`} actions={<>{codes.length > 1 && <Segments label="Currency" value={cur} onChange={setCode} options={codes.map((c) => ({ value: c, label: c }))} />}<Picker label="Period" value={period} onChange={(e) => setPeriod(e.target.value as keyof typeof PERIODS)}>{Object.entries(PERIODS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Picker></>}>
        {dayLabel(from, { day: 'numeric', month: 'long' })}{from !== to && ` to ${dayLabel(to, { day: 'numeric', month: 'long', year: 'numeric' })}`}
      </PageHeader>
      {q.error && d && <div className="mb-4"><Alert tone="warn" action={<button className="font-semibold underline" onClick={() => void q.refetch()}>Try again</button>}>These figures could not be refreshed and may be out of date.</Alert></div>}
      {q.error && !d ? <div className="card"><Failed error={q.error} onRetry={() => void q.refetch()} /></div> : !d ? <Loading /> : (
        <div className="grid gap-4 xl:grid-cols-12">
          {d.sales && <>
            <section className="relative isolate overflow-hidden rounded-xl bg-lagoon-700 px-6 py-6 text-white xl:col-span-5 dark:bg-lagoon-800">
              <div className="absolute inset-y-0 right-0 -z-10 w-1/2 opacity-60 [mask-image:linear-gradient(100deg,transparent_10%,black)]"><Weave cols={7} rows={6} seed={41} className="size-full" /></div>
              <h2 className="font-medium text-lagoon-100">Sales after returns</h2>
              <p className="mt-2 text-[2.75rem] leading-none font-semibold tracking-[-0.035em] sm:text-5xl">{moneyRound(t?.total ?? 0, fmt)}</p>
              <div className="mt-3"><Delta value={t?.changePct.total} onDark /></div>
              {combined && <p className="mt-4 border-t border-white/15 pt-3 text-sm text-lagoon-100">{combined.missing.length ? `Add an exchange rate for ${combined.missing.join(' and ')} to see one figure for every store.` : <>All stores together: <strong className="text-white">{moneyRound(combined.total ?? 0, currency(combined.currency))}</strong> at your own rates</>}</p>}
            </section>
            <div className="grid gap-4 sm:grid-cols-3 xl:col-span-7">
              <Metric label="Orders" value={count(t?.orders ?? 0)} delta={<Delta value={t?.changePct.orders} />} />
              <Metric label="Average order" value={t?.averageOrder ? moneyRound(t.averageOrder, fmt) : '–'} delta={<Delta value={t?.changePct.averageOrder} />} />
              {t?.profit !== undefined ? <Metric label="Gross profit" value={moneyShort(t.profit, fmt)} note={`${percent(t.marginPct)} of sales before tax`} /> : <Metric label="Units sold" value={count(t?.units ?? 0)} note={`${count(t?.returnCount ?? 0)} returns`} />}
            </div>
            <ChartCard className="xl:col-span-8" title="Sales by day" legend={<Legend items={[{ label: 'This period', color: 'var(--series-1)' }, { label: 'Period before', color: 'var(--compare)', dashed: true }]} />}
              chart={days.some((x) => x.value || x.before) ? <Trend data={days} name="Sales" format={(v) => money(v, fmt)} axis={(v) => moneyAxis(v, fmt)} tick={(l) => dayLabel(l)} /> : <Empty icon={Receipt} title="No sales in this period">Sales appear here as soon as the first one is made.</Empty>}
              table={{ head: ['Day', 'This period', 'Period before'], rows: days.map((x) => [dayLabel(x.label), money(x.value, fmt), x.before === null ? '–' : money(x.before, fmt)]) }} />
            <Card className="xl:col-span-4" title="How people paid">{tenders.length ? <Shares parts={tenders.map((x) => ({ label: label(x.tenderCode), value: Number(D(x.amount).minus(x.refunded)), text: moneyShort(D(x.amount).minus(x.refunded), fmt), color: TENDER_COLOR[x.tenderCode] ?? 'var(--compare)' }))} /> : <p className="text-soft">No payments in this period.</p>}</Card>
            <Card className="xl:col-span-4" title="Categories" note="Sales before tax">{mine(d.sales.byCategory).length ? <Bars rows={mine(d.sales.byCategory).map((x) => ({ label: x.label, value: Number(x.net), text: moneyShort(x.net, fmt) }))} /> : <p className="text-soft">Nothing sold in this period.</p>}</Card>
            <Card className="xl:col-span-4" title="Best sellers" note="Sales before tax">{mine(d.sales.topProducts).length ? <Bars rows={mine(d.sales.topProducts).map((x) => ({ label: x.label, value: Number(x.net), text: moneyShort(x.net, fmt), note: `${count(x.units)} sold` }))} /> : <p className="text-soft">Nothing sold in this period.</p>}</Card>
          </>}
          <div className="grid content-start gap-4 xl:col-span-4">
            <Card title="Waiting for you">{waiting.length ? <ul className="divide-y divide-line">{waiting.map(([k, n]) => <li key={k} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"><span className="num grid h-7 min-w-7 place-items-center rounded-md bg-accent-soft px-1.5 font-bold text-accent-text">{n}</span>{WAITING_AT[k] ? <Link to={WAITING_AT[k]} className="flex-1 hover:underline">{WAITING[k][n === 1 ? 0 : 1]}</Link> : WAITING[k][n === 1 ? 0 : 1]}</li>)}</ul> : <p className="flex items-center gap-2.5 text-soft"><CircleCheckBig className="size-4 text-good-text" aria-hidden />Nothing needs your attention.</p>}</Card>
            {stock && <Card title="Stock" actions={stock.outOfStock > 0 ? <Badge tone="bad" dot>{stock.outOfStock} out of stock</Badge> : <Badge tone="good" dot>All in stock</Badge>}><dl className="space-y-2.5">{([stock.value !== undefined && ['Value at cost', moneyShort(stock.value, fmt)], ['Units on hand', count(stock.units)], ['Running low', count(stock.lowStock)]] as (false | [string, string])[]).filter((x) => !!x).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-soft">{k}</dt><dd className="num font-semibold">{v}</dd></div>)}</dl></Card>}
          </div>
          {d.sales && <Card flush className="xl:col-span-12" title="Latest sales"><DataTable label="Latest sales" rows={d.sales.recent} rowKey={(r) => r.id} onOpen={can('sales.read') ? (r) => void go(`/sales/${r.id}`) : undefined} empty={<Empty icon={Receipt} title="No sales yet" />} columns={[
            { key: 'number', header: 'Invoice', cell: (r) => <span className="num font-semibold">{r.number}</span> }, { key: 'customer', header: 'Customer', cell: (r) => r.customerName ?? <span className="text-faint">Walk-in</span> }, { key: 'at', header: 'Sold', cell: (r) => <span className="num whitespace-nowrap text-soft">{dateTime(r.soldAt, me.stores.find((s) => s.id === r.storeId)?.timezone)}</span> }, { key: 'by', header: 'Cashier', cell: (r) => <span className="text-soft">{r.cashierName}</span> }, { key: 'status', header: 'Status', cell: (r) => <Status value={r.status} /> }, { key: 'total', header: 'Total', align: 'right', cell: (r) => <span className="font-semibold">{money(r.total, currency(r.currencyCode))}</span> }]} /></Card>}
        </div>
      )}
    </>
  );
}
const Loading = () => <div className="grid gap-4 xl:grid-cols-12" role="status" aria-label="Loading your figures"><Skeleton className="h-44 rounded-xl xl:col-span-5" /><div className="grid gap-4 sm:grid-cols-3 xl:col-span-7">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-full min-h-28 rounded-xl" />)}</div><Skeleton className="h-80 rounded-xl xl:col-span-8" /><Skeleton className="h-80 rounded-xl xl:col-span-4" /></div>;
