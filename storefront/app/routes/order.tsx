import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLoaderData, useRevalidator, useSearchParams, type LoaderFunctionArgs, type MetaArgs } from 'react-router';
import { Parcel } from '../components/parcel';
import { api } from '../lib/api';
import { load } from '../lib/api.server';
import { day, money } from '../lib/format';
import type { Order } from '../lib/types';

export const loader = ({ request, params }: LoaderFunctionArgs) => load<Order>(request, `/orders/${encodeURIComponent(params.token!)}`);
export const meta = ({ loaderData, matches }: MetaArgs<typeof loader>) => [{ title: `Order ${loaderData?.number ?? ''} | ${(matches[0]?.loaderData as any)?.info.name ?? ''}` }, { name: 'robots', content: 'noindex' }, { name: 'referrer', content: 'same-origin' }];
export default function OrderPage() {
  const o = useLoaderData<typeof loader>(), [params] = useSearchParams(), re = useRevalidator(), [error, setError] = useState(''), [busy, setBusy] = useState(false), m = (n: number) => money(o.currency, n);
  const pickup = o.fulfilment === 'PICKUP', cancelled = o.status === 'CANCELLED';
  const stages = [['CONFIRMED', 'Order received'], ['PACKED', pickup ? 'Packed, ready to collect' : 'Packed'], ...(pickup ? [] : [['SHIPPED', 'On its way']]), ['COMPLETED', pickup ? 'Collected' : 'Delivered']];
  const reached = Math.max(0, stages.findIndex((s) => s[0] === o.status));
  // Coming back from a payment page: ask the payment company once, then again shortly after.
  useEffect(() => { if (!o.checking || o.due <= 0) return; let n = 0; const ask = () => api(`/orders/${o.token}/check`, 'POST').then(() => re.revalidate()).catch(() => {}); ask(); const t = setInterval(() => { if (++n > 5) clearInterval(t); else ask(); }, 5000); return () => clearInterval(t); }, [o.checking, o.due > 0]);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(''); try { await f(); await re.revalidate(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  return <div className="wrap max-w-3xl pt-8">
    <h1 className="text-3xl font-bold">{cancelled ? 'Order cancelled' : params.has('new') ? 'Thank you, we have your order' : o.status === 'COMPLETED' ? 'Your order is complete' : 'Your order'}</h1>
    <p className="mt-1 text-soft">Order {o.number}, {day(o.placedAt)}. Keep this page's address to follow it.</p>
    {!cancelled && <Parcel stages={stages.map((s) => s[1])} reached={reached} />}
    {!cancelled && <ol className="mt-6 space-y-0">{stages.map(([code, label], i) => { const done = i <= reached, at = o.steps.find((s) => s.status === code)?.at; return <li key={code} aria-current={i === reached ? 'step' : undefined} className="relative flex gap-4 pb-6 last:pb-0">
      {i < stages.length - 1 && <span aria-hidden className={`absolute top-8 bottom-0 left-3.75 w-0.5 ${i < reached ? 'bg-brand' : 'bg-line'}`} />}
      <span className={`grid size-8 shrink-0 place-items-center rounded-full ${done ? 'bg-brand text-on-brand' : 'border-2 border-line'}`}>{done && <Check aria-hidden className="size-4" />}</span>
      <span className={done ? 'font-semibold' : 'text-faint'}>{label}{done && at && <span className="block text-sm font-normal text-soft">{day(at)}</span>}{!done && <span className="sr-only">, not yet</span>}</span>
    </li>; })}</ol>}
    {(o.courier || o.trackingNo) && <p className="note mt-4">Sent with {o.courier ?? 'courier'}{o.trackingNo && `, tracking number ${o.trackingNo}`}.</p>}
    {o.claim && <p className="note mt-4">We are checking your {o.claim.label} payment, transaction ID {o.claim.reference}.</p>}
    {o.checking && o.due > 0 && <p className="note mt-4" role="status">Waiting for your payment to be confirmed…</p>}
    {!cancelled && o.due > 0 && !o.claim && <div className="mt-6"><p className="font-semibold">{m(o.due)} to pay{o.payOnDelivery ? (pickup ? ' when you collect' : ' on delivery') : ''}</p>
      {o.canPay && <div className="mt-2 flex flex-wrap gap-2">{o.online.map((g) => <button key={g.id} disabled={busy} className="btn-brand" onClick={() => run(async () => { const r = await api<{ url: string | null }>(`/orders/${o.token}/pay`, 'POST', { gatewayId: g.id }); if (r.url) location.assign(r.url); })}>Pay now with {g.name}</button>)}</div>}</div>}
    <section className="mt-8 rounded-3xl bg-mist p-5">
      <h2 className="mb-3 text-xl font-bold">What you ordered</h2>
      <ul className="space-y-2">{o.lines.map((l, i) => <li key={i} className="flex justify-between gap-4"><span>{l.quantity} × {l.slug ? <Link to={`/p/${l.slug}`} className="underline underline-offset-4">{l.title}</Link> : l.title}{l.options.length > 0 && ` (${l.options.join(', ')})`}</span><span className="tabular-nums">{m(l.total)}</span></li>)}</ul>
      <dl className="mt-3 space-y-1 border-t border-ink/10 pt-3 tabular-nums">
        {o.charges.map((c, i) => <div key={i} className="flex justify-between"><dt>{c.title}</dt><dd>{m(c.total)}</dd></div>)}
        <div className="flex justify-between text-lg font-bold"><dt>Total</dt><dd>{m(o.total)}</dd></div>
        {o.tax > 0 && <div className="flex justify-between text-sm text-soft"><dt>{o.pricesIncludeTax ? 'Includes' : 'With'} {o.taxName}</dt><dd>{m(o.tax)}</dd></div>}
        {o.payments.map((p, i) => <div key={i} className="flex justify-between text-good"><dt>Paid by {p.label}</dt><dd>{m(p.amount)}</dd></div>)}
      </dl>
    </section>
    <section className="mt-6 grid gap-4 sm:grid-cols-2">
      <div><h2 className="font-bold">{pickup ? 'Collect from' : 'Deliver to'}</h2><p className="text-soft">{pickup ? <>{o.store?.name}<br />{o.store?.address}<br />{o.store?.phone}</> : <>{o.name}<br />{o.address}<br />{o.phone}</>}</p></div>
      {o.giftNote && <div><h2 className="font-bold">Gift message</h2><p className="text-soft">{o.giftNote}</p></div>}
    </section>
    {o.invoice && <p className="mt-4 text-sm text-soft">Invoice {o.invoice}. Show it to return or exchange in any of our stores.</p>}
    {error && <p className="alarm mt-4" role="alert">{error}</p>}
    <div className="mt-8 flex flex-wrap gap-3"><Link to="/shop" className="btn-brand">Continue shopping</Link>{o.canCancel && <button disabled={busy} className="btn-line" onClick={() => { if (confirm('Cancel this order?')) void run(() => api(`/orders/${o.token}/cancel`, 'POST')); }}>Cancel order</button>}</div>
  </div>;
}
