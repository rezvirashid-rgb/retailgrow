import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSession } from '@/app/session';
import { Bars, ChartCard, Metric } from '@/components/charts';
import { Load } from '@/components/record';
import { Card, Picker } from '@/components/ui';
import { api } from '@/services/api';
import { count, dayLabel, money, today } from '@/utils/format';
import { PerShop, type ShopRow } from './api';

interface Report { days: { day: string; visits: number; baskets: number; checkouts: number; orders: number; cancelled: number; total: number }[]; totals: { visits: number; baskets: number; checkouts: number; orders: number; cancelled: number; total: number }; products: { id: number; title: string; views: number; sold: number }[]; searches: { label: string; n: number }[]; notFound: { label: string; n: number }[]; rooms: { label: string; n: number }[] }
export function OnlineFigures() {
  const [days, setDays] = useState(30);
  return <PerShop title="Online figures" note="Visits and searches are counted without following anyone." actions={() => <Picker label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></Picker>}>{(shop) => <Figures shop={shop} days={days} />}</PerShop>;
}
function Figures({ shop, days }: { shop: ShopRow; days: number }) {
  const { currency } = useSession(), c = currency(shop.currencyCode), q = useQuery({ queryKey: ['online', 'report', shop.id, days], queryFn: () => api.get<Report>(`/online/shops/${shop.id}/report`, { from: today(undefined, 1 - days), to: today(undefined, 1) }) });
  return <Load query={q}>{(r) => {
    const t = r.totals, words = (title: string, rows: { label: string; n: number }[], none: string) => <Card title={title}>{rows.length ? <Bars rows={rows.map((x) => ({ label: x.label, value: x.n, text: count(x.n) }))} /> : <p className="text-faint">{none}</p>}</Card>;
    // Steps of one journey, so they share one scale and one colour.
    const steps = [['Visits', t.visits], ['Started a bag', t.baskets], ['Reached checkout', t.checkouts], ['Placed an order', t.orders]] as const;
    return <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Sales online" value={money(t.total, c)} note="Cancelled orders left out" /><Metric label="Orders" value={count(t.orders)} note={`${count(t.cancelled)} cancelled`} /><Metric label="Visits" value={count(t.visits)} /><Metric label="Average order" value={money(t.orders > t.cancelled ? t.total / (t.orders - t.cancelled) : 0, c)} /></div>
      <ChartCard title="From visit to order" chart={<Bars rows={steps.map(([label, n]) => ({ label, value: n, text: count(n) }))} />} table={{ head: ['Day', 'Visits', 'Bags', 'Checkouts', 'Orders', 'Sales'], rows: r.days.map((d) => [dayLabel(d.day), d.visits, d.baskets, d.checkouts, d.orders, money(d.total, c)]) }} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Most looked at">{r.products.length ? <table className="w-full"><thead><tr className="text-xs text-faint"><th className="pb-2 text-left">Product</th><th className="pb-2 text-right">Views</th><th className="pb-2 text-right">Ordered</th></tr></thead><tbody>{r.products.map((p) => <tr key={p.id} className="border-t border-line"><td className="py-2">{p.title}</td><td className="num text-right">{count(p.views)}</td><td className="num text-right">{count(p.sold)}</td></tr>)}</tbody></table> : <p className="text-faint">Nothing viewed yet.</p>}</Card>
        {words('Searched for', r.searches, 'No searches yet.')}{words('Searched and not found', r.notFound, 'Every search found something.')}{words('Rooms walked', r.rooms, 'No visits to rooms yet.')}</div>
    </div>;
  }}</Load>;
}
