import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, type MetaArgs } from 'react-router';
import { Totals, useQuote } from '../components/bill';
import { Empty } from '../components/ui';
import { api, ApiError, signedIn } from '../lib/api';
import { useBag, useInfo, useMoney } from '../lib/shop';

export const meta = ({ matches }: MetaArgs) => [{ title: `Checkout | ${(matches[0]?.loaderData as any)?.info.name ?? ''}` }, { name: 'robots', content: 'noindex' }];
const Choice = ({ name, value, now, set, children }: { name: string; value: string; now: string; set: (v: string) => void; children: ReactNode }) => <label className="flex cursor-pointer gap-3 rounded-2xl border border-line p-4 has-checked:border-brand has-checked:bg-mist"><input type="radio" name={name} checked={now === value} onChange={() => set(value)} className="mt-1 size-4 accent-(--brand)" /><span className="min-w-0 flex-1">{children}</span></label>;

export default function Checkout() {
  const bag = useBag(), { info } = useInfo(), money = useMoney(), go = useNavigate();
  const [f, setF] = useState({ name: '', phone: '', email: '', line: '', city: '', region: '', postalCode: '', note: '', giftNote: '', reference: '' });
  const [how, setHow] = useState<'DELIVERY' | 'PICKUP'>(info.delivery ? 'DELIVERY' : 'PICKUP'), [store, setStore] = useState(String(info.stores[0]?.id ?? '')), [pay, setPay] = useState(''), [usePoints, setUsePoints] = useState(false), [news, setNews] = useState(false);
  const [error, setError] = useState(''), [fields, setFields] = useState<Record<string, string>>({}), [sending, setSending] = useState(false), ref = useRef(''), done = useRef(false), alarm = useRef<HTMLParagraphElement>(null);
  const address = how === 'DELIVERY' ? { line: f.line, city: f.city, region: f.region, postalCode: f.postalCode } : null;
  const { quote, error: quoteError, refresh } = useQuote(bag.ready && bag.items.length ? { items: bag.items, coupons: bag.coupons, fulfilment: how, storeId: how === 'PICKUP' ? Number(store) : null, address: how === 'DELIVERY' ? { city: f.city, region: f.region, postalCode: f.postalCode } : null } : null);
  // A signed-in shopper does not type their details again.
  useEffect(() => { if (signedIn()) api('/me').then((me) => { const a = me.addresses[0]; setF((x) => ({ ...x, name: x.name || me.name, phone: x.phone || me.phone || '', email: x.email || me.email || '', line: x.line || a?.line || '', city: x.city || a?.city || '', region: x.region || a?.region || '', postalCode: x.postalCode || a?.postalCode || '' })); }).catch(() => {}); }, []);
  useEffect(() => { if (error) alarm.current?.focus(); }, [error]);
  const options = [
    ...(how === 'DELIVERY' && info.payment.cod && (quote?.delivery ? quote.delivery.cod : true) ? [{ key: 'COD', label: 'Cash on delivery', text: 'Pay when your order arrives.' }] : []),
    ...(how === 'PICKUP' && info.payment.atStore ? [{ key: 'STORE', label: 'Pay at the store', text: 'Pay when you collect.' }] : []),
    ...info.payment.online.map((g) => ({ key: `ONLINE:${g.id}`, label: g.name, text: 'You go to their secure page to pay.' })),
    ...info.payment.manual.map((m) => ({ key: `MANUAL:${m.code}`, label: m.label, text: m.instructions })),
  ];
  const picked = options.some((o) => o.key === pay) ? pay : options[0]?.key ?? '';
  const points = usePoints && quote?.points ? quote.points.usable : 0, due = quote ? Math.max(0, quote.total - (points ? quote.points!.worth : 0)) : 0, free = !!quote && due === 0;
  if (done.current) return <p className="wrap py-20 text-center" role="status">Taking you to your order…</p>;
  if (bag.ready && !bag.items.length) return <Empty title="Your bag is empty" text="Add something before checking out." />;
  if (!info.open) return <Empty title="Ordering is off" text="This shop is still in preview." />;
  const short = quote?.lines.some((l) => l.quantity < l.asked) || !!quote?.gone.length;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!quote || sending) return; setSending(true); setError(''); setFields({});
    const [type, what] = free ? ['NONE', ''] : picked.split(':'); ref.current ||= crypto.randomUUID();
    try {
      const r = await api<{ token: string; pay: { url: string | null } | null; payError?: string }>('/orders', 'POST', { ref: ref.current, cart: bag.cart, items: bag.items, coupons: bag.coupons, fulfilment: how, storeId: how === 'PICKUP' ? Number(store) : null, address, name: f.name, phone: f.phone, email: f.email || null, note: f.note || null, giftNote: f.giftNote || null, marketing: news, points: points || undefined, total: quote.total,
        pay: type === 'ONLINE' ? { type, gatewayId: Number(what) } : type === 'MANUAL' ? { type, code: what, reference: f.reference } : { type } });
      done.current = true; bag.clear();
      if (r.pay?.url) location.assign(r.pay.url); else go(`/order/${r.token}?new=1`, { replace: true });
    } catch (x) {
      const err = x as ApiError; setError(err.message); setFields(Object.fromEntries((err.details ?? []).map((d) => [d.field ?? '', d.message]))); setSending(false);
      // After a refusal nothing was saved, so the next try is a new order. After a lost connection it may have been, so the same number is sent again.
      if (err.code !== 'OFFLINE') ref.current = '';
      if (['TOTAL_CHANGED', 'INSUFFICIENT_STOCK', 'SOLD_OUT', 'GONE', 'COUPON_REJECTED'].includes(err.code)) refresh();
    }
  };
  const input = (key: keyof typeof f, label: string, props: Record<string, unknown> = {}) => <label className="block min-w-0"><span className="label">{label}</span><input className="field" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} aria-invalid={!!fields[key === 'line' ? 'address.line' : key]} {...props} />{fields[key === 'line' ? 'address.line' : key] && <span className="text-sm text-bad">{fields[key === 'line' ? 'address.line' : key]}</span>}</label>;
  const h = 'mb-3 text-xl font-bold';
  return <div className="wrap pt-6">
    <h1 className="text-3xl font-bold">Checkout</h1>
    <form onSubmit={submit} className="mt-6 grid gap-10 md:grid-cols-[1.4fr_1fr]">
      <div className="min-w-0 space-y-8">
        <section><h2 className={h}>Your details</h2><div className="grid gap-3 sm:grid-cols-2">{input('name', 'Name', { required: true, autoComplete: 'name', maxLength: 100 })}{input('phone', 'Phone', { required: true, type: 'tel', autoComplete: 'tel', inputMode: 'tel' })}<div className="sm:col-span-2">{input('email', 'Email, for your receipt (optional)', { type: 'email', autoComplete: 'email' })}</div></div></section>
        {info.delivery && info.pickup && <fieldset><legend className={h}>How you get it</legend><div className="grid gap-2 sm:grid-cols-2"><Choice name="how" value="DELIVERY" now={how} set={(v) => setHow(v as 'DELIVERY')}>Deliver to me</Choice><Choice name="how" value="PICKUP" now={how} set={(v) => setHow(v as 'PICKUP')}>Collect from a store</Choice></div></fieldset>}
        {how === 'DELIVERY' ? <section><h2 className={h}>Delivery address</h2><div className="grid gap-3 sm:grid-cols-2"><div className="sm:col-span-2">{input('line', 'House, road and area', { required: true, autoComplete: 'street-address', maxLength: 200 })}</div>{input('city', 'City', { required: true, autoComplete: 'address-level2' })}{input('postalCode', 'Postal code', { autoComplete: 'postal-code', required: info.country === 'US' })}{info.country === 'US' && input('region', 'State, two letters', { required: true, autoComplete: 'address-level1', maxLength: 2 })}</div>
          {quote?.noDelivery && f.city.length > 1 && <p className="alarm mt-3">We do not deliver there yet. <Link to="/help/delivery" className="underline">See where we deliver</Link>.</p>}
          {quote?.delivery && <p className="note mt-3">{quote.delivery.zone}: arrives in {quote.delivery.daysMin === quote.delivery.daysMax ? quote.delivery.daysMin : `${quote.delivery.daysMin} to ${quote.delivery.daysMax}`} days.</p>}</section>
          : <fieldset><legend className={h}>Which store</legend><div className="space-y-2">{info.stores.map((s) => <Choice key={s.id} name="store" value={String(s.id)} now={store} set={setStore}><span className="font-medium">{s.name}</span>{s.address && <span className="block text-sm text-soft">{s.address}</span>}</Choice>)}</div></fieldset>}
        <fieldset><legend className={h}>Payment</legend>
          {quote?.points && quote.points.usable > 0 && <label className="note mb-3 flex gap-3"><input type="checkbox" checked={usePoints} onChange={(e) => setUsePoints(e.target.checked)} className="size-5 accent-(--brand)" />Use {quote.points.usable} points and save {money(quote.points.worth)}</label>}
          {free ? <p className="note">Your points cover this order.</p> : options.length ? <div className="space-y-2">{options.map((o) => <Choice key={o.key} name="pay" value={o.key} now={picked} set={setPay}><span className="font-medium">{o.label}</span><span className="block text-sm whitespace-pre-line text-soft">{o.text}</span></Choice>)}</div> : <p className="alarm">No way to pay is available for this choice.</p>}
          {!free && picked.startsWith('MANUAL') && <div className="mt-3"><p className="note mb-3">Send <strong>{money(due)}</strong> first, then type the transaction ID you receive.</p>{input('reference', 'Transaction ID', { required: true, maxLength: 60, autoCapitalize: 'characters' })}</div>}
        </fieldset>
        <section className="space-y-3">{input('note', 'Note for the shop (optional)', { maxLength: 300 })}{input('giftNote', 'Gift message (optional)', { maxLength: 300 })}<label className="flex gap-3 text-sm"><input type="checkbox" checked={news} onChange={(e) => setNews(e.target.checked)} className="size-5 shrink-0 accent-(--brand)" />Send me offers from {info.name}</label></section>
      </div>
      <aside aria-label="Order summary" className="h-fit space-y-4 rounded-3xl bg-mist p-5 md:sticky md:top-4">
        {quote ? <><ul className="space-y-1 text-sm">{quote.lines.map((l) => <li key={l.variantId} className="flex justify-between gap-3"><span>{l.quantity} × {l.title}{l.options.length > 0 && ` (${l.options.join(', ')})`}</span><span className="tabular-nums">{money(l.total)}</span></li>)}</ul><Totals quote={quote} chosen />{points > 0 && <p className="flex justify-between font-semibold"><span>To pay after points</span><span className="tabular-nums">{money(due)}</span></p>}</> : <p className="text-soft" role="status">Working out your total…</p>}
        {short && <p className="alarm">Something changed in your bag. <Link to="/bag" className="underline">Look again</Link>.</p>}
        {(error || quoteError) && <p ref={alarm} tabIndex={-1} className="alarm" role="alert">{error || quoteError}</p>}
        <button className="btn-brand w-full text-base" disabled={!quote || sending || short || (how === 'DELIVERY' && quote.noDelivery) || (!free && !options.length)}>{sending ? 'Placing your order…' : 'Place order'}</button>
        <p className="text-xs text-soft">{['terms', 'privacy', 'returns'].filter((k) => info.policies[k]).map((k) => <Link key={k} to={`/help/${k}`} className="mr-3 underline">{k[0].toUpperCase() + k.slice(1)}</Link>)}</p>
      </aside>
    </form>
  </div>;
}
