import { Minus, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, type MetaArgs } from 'react-router';
import { Totals, useQuote } from '../components/bill';
import { Empty, Photo } from '../components/ui';
import { api } from '../lib/api';
import { stockText } from '../lib/format';
import { useBag, useInfo, useMoney, type BagLine } from '../lib/shop';

export const meta = ({ matches }: MetaArgs) => [{ title: `Your bag | ${(matches[0]?.loaderData as any)?.info.name ?? ''}` }, { name: 'robots', content: 'noindex' }];
export default function BagPage() {
  const bag = useBag(), { info } = useInfo(), money = useMoney();
  const { quote, error, busy } = useQuote(bag.ready && bag.items.length ? { items: bag.items, coupons: bag.coupons } : null), [code, setCode] = useState('');
  // A reminder link opened on a device with no bag brings back the saved one.
  useEffect(() => { if (bag.ready && !bag.items.length && bag.cart) api<{ items: BagLine[] }>(`/cart/${bag.cart}`).then((c) => c.items.forEach((i) => bag.set(i.variantId, i.quantity))).catch(() => {}); }, [bag.ready]);
  // Things that are no longer sold leave the bag.
  useEffect(() => { quote?.gone.forEach((id) => bag.set(id, 0)); }, [quote]);
  if (!bag.ready) return <p className="wrap py-20 text-center text-soft" role="status">Opening your bag…</p>;
  if (!bag.items.length) return <Empty title="Your bag is empty" text="Things you add appear here." />;
  const apply = (e: FormEvent) => { e.preventDefault(); const c = code.trim(); if (c && !bag.coupons.includes(c.toUpperCase())) bag.setCoupons([...bag.coupons, c.toUpperCase()].slice(-5)); setCode(''); };
  const lines = quote?.lines.filter((l) => bag.items.some((i) => i.variantId === l.variantId)) ?? [], short = lines.filter((l) => l.quantity < l.asked);
  return <div className="wrap pt-6">
    <h1 className="text-3xl font-bold">Your bag</h1>
    {error && <p className="alarm mt-4" role="alert">{error}</p>}
    {!quote && !error && <p className="mt-6 text-soft" role="status">Checking prices and stock…</p>}
    {quote && <div className="mt-6 grid gap-10 md:grid-cols-[1.4fr_1fr]">
      <ul className="divide-y divide-line border-y border-line">{lines.map((l) => { const want = bag.items.find((i) => i.variantId === l.variantId)!.quantity; return <li key={l.variantId} className="flex gap-4 py-4">
        <Link to={`/p/${l.slug}?v=${l.variantId}`} className="size-24 shrink-0 overflow-hidden rounded-xl bg-mist" tabIndex={-1} aria-hidden><Photo picture={l.picture} sizes="96px" /></Link>
        <div className="min-w-0 flex-1">
          <Link to={`/p/${l.slug}?v=${l.variantId}`} className="font-medium">{l.title}</Link>
          {l.options.length > 0 && <p className="text-sm text-soft">{l.options.join(', ')}</p>}
          <p className="text-sm tabular-nums">{money(l.unitPrice)} each</p>
          {l.quantity < want && <p className="text-sm font-semibold text-bad">{l.quantity ? `Only ${l.quantity} available` : stockText({ state: 'OUT' })}</p>}
          <div className="mt-2 flex items-center gap-1">
            <button className="grid size-10 place-items-center rounded-full border border-line" onClick={() => bag.set(l.variantId, want - 1)} aria-label={`One fewer ${l.title}`}><Minus aria-hidden className="size-4" /></button>
            <span className="w-10 text-center font-semibold tabular-nums" aria-label="Quantity">{want}</span>
            <button className="grid size-10 place-items-center rounded-full border border-line disabled:opacity-40" disabled={want >= 99 || l.quantity < want} onClick={() => bag.set(l.variantId, want + 1)} aria-label={`One more ${l.title}`}><Plus aria-hidden className="size-4" /></button>
            <button className="ml-2 grid size-10 place-items-center rounded-full text-soft hover:bg-mist" onClick={() => bag.set(l.variantId, 0)} aria-label={`Remove ${l.title}`}><Trash2 aria-hidden className="size-4" /></button>
          </div>
        </div>
        <p className="font-semibold tabular-nums">{money(l.total)}</p>
      </li>; })}</ul>
      <div className="h-fit space-y-4 md:sticky md:top-4">
        <form onSubmit={apply} className="flex gap-2"><input className="field" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Discount code" aria-label="Discount code" maxLength={40} /><button className="btn-line">Apply</button></form>
        {bag.coupons.map((c) => { const no = quote.refused.find((r) => r.code.toUpperCase() === c); return <p key={c} className={no ? 'alarm' : 'note'}>{c}: {no ? no.reason : 'applied'} <button className="ml-2 underline" onClick={() => bag.setCoupons(bag.coupons.filter((x) => x !== c))}>Remove</button></p>; })}
        <Totals quote={quote} />
        {info.delivery?.freeAbove != null && quote.subtotal - quote.discount < info.delivery.freeAbove && <p className="note">Add {money(info.delivery.freeAbove - quote.subtotal + quote.discount)} more and delivery is free wherever we deliver.</p>}
        {short.length ? <p className="alarm" role="alert">Some items are not available in that quantity. Change them to continue.</p> : null}
        {!info.open ? <p className="note">Ordering is off while the shop is in preview.</p> : <Link to="/checkout" aria-disabled={!!short.length || busy} onClick={(e) => { if (short.length) e.preventDefault(); }} className={`btn-brand w-full ${short.length ? 'pointer-events-none opacity-50' : ''}`}>Check out</Link>}
      </div>
    </div>}
  </div>;
}
