import { Heart, RotateCcw, Store as StoreIcon, Truck } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { fly } from '../lib/fly';
import { useView } from '../three/stage';
import { Link, useLoaderData, useSearchParams, type LoaderFunctionArgs, type MetaArgs } from 'react-router';
import { Grid, Photo, Stars } from '../components/ui';
import { api, ApiError, signedIn } from '../lib/api';
import { load } from '../lib/api.server';
import { day, img, stockText } from '../lib/format';
import { useBag, useInfo, useMoney } from '../lib/shop';
import type { Product } from '../lib/types';

export const loader = ({ request, params }: LoaderFunctionArgs) => load<Product>(request, `/products/${encodeURIComponent(params.slug!)}`);
export const meta = ({ loaderData: p, matches }: MetaArgs<typeof loader>) => {
  const root = matches[0]?.loaderData as any; if (!p || !root) return [];
  const image = p.images[0] && `${root.origin}${img(p.images[0].url, 960)}`, description = (p.story ?? `${p.title} from ${root.info.name}`).slice(0, 160);
  return [{ title: `${p.title} | ${root.info.name}` }, { name: 'description', content: description }, { property: 'og:title', content: p.title }, { property: 'og:description', content: description }, ...(image ? [{ property: 'og:image', content: image }] : []),
    { 'script:ld+json': { '@context': 'https://schema.org', '@type': 'Product', name: p.title, description, image, sku: p.variants[0]?.sku, brand: p.brand ? { '@type': 'Brand', name: p.brand } : undefined, aggregateRating: p.rating ? { '@type': 'AggregateRating', ratingValue: p.rating.average, reviewCount: p.rating.n } : undefined, offers: { '@type': 'AggregateOffer', priceCurrency: root.info.currency.code, lowPrice: p.price, highPrice: p.priceTo, availability: `https://schema.org/${p.inStock ? 'InStock' : 'OutOfStock'}` } } }];
};
const Viewer = lazy(() => import('../three/viewer'));
export default function ProductPage() { const p = useLoaderData<typeof loader>(); return <View key={p.id} p={p} />; }

function View({ p }: { p: Product }) {
  const { info } = useInfo(), money = useMoney(), bag = useBag(), [params, setParams] = useSearchParams();
  const first = p.variants.find((v) => String(v.id) === params.get('v')) ?? p.variants.find((v) => v.stock.state !== 'OUT') ?? p.variants[0];
  const [chosen, setChosen] = useState(first.id), v = p.variants.find((x) => x.id === chosen) ?? first, [shot, setShot] = useState(0), solid = useView(), [turning, setTurning] = useState(false), frame = useRef<HTMLDivElement>(null);
  // A photo that belongs to the chosen colour comes first.
  const photos = [...p.images].sort((a, b) => Number(!!b.option && v.options.includes(b.option)) - Number(!!a.option && v.options.includes(a.option))).filter((x) => !x.option || v.options.includes(x.option));
  const gallery = photos.length ? photos : p.images;
  const choose = (at: number, value: string) => { const want = v.options.map((o, i) => (i === at ? value : o)), next = p.variants.find((x) => x.options.every((o, i) => o === want[i])) ?? p.variants.find((x) => x.options[at] === value)!; setChosen(next.id); setShot(0); const q = new URLSearchParams(params); q.set('v', String(next.id)); setParams(q, { replace: true, preventScrollReset: true }); };
  const out = v.stock.state === 'OUT';
  const add = <button className="btn-brand w-full text-base" disabled={out || !bag.ready || !info.open} onClick={() => { bag.add(v.id); const g = gallery[shot] ?? gallery[0]; if (g) fly(img(g.url, 320), frame.current); }}>{out ? 'Out of stock' : 'Add to bag'}</button>;
  return <div className="wrap pt-4">
    <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap gap-x-2 text-sm text-soft">{p.trail.map((t, i) => <span key={t.slug}>{i > 0 && <span aria-hidden className="mr-2">/</span>}<Link to={`/c/${t.slug}`} className="underline-offset-4 hover:underline">{t.name}</Link></span>)}</nav>
    <div className="grid gap-6 md:grid-cols-[1.15fr_1fr] md:gap-10">
      <div className="min-w-0">
        <div ref={frame} className="relative aspect-4/5 overflow-hidden rounded-3xl bg-mist">
          {turning && solid && p.model ? <Suspense fallback={<p className="grid size-full place-items-center text-soft">Opening the 3D model…</p>}><Viewer url={p.model} title={p.title} /></Suspense> : <Photo picture={gallery[shot] ?? gallery[0]} eager sizes="(min-width: 768px) 600px, 100vw" />}
          {solid && p.model && <button type="button" className="chip absolute top-3 right-3 bg-paper" onClick={() => setTurning(!turning)}>{turning ? 'Show the photo' : 'Turn it in 3D'}</button>}
        </div>
        {gallery.length > 1 && <ul className="mt-3 flex gap-2 overflow-x-auto">{gallery.map((g, i) => <li key={g.url}><button onClick={() => { setShot(i); setTurning(false); }} aria-label={`Photo ${i + 1}`} aria-pressed={i === shot} className="block size-18 overflow-hidden rounded-xl border-2 border-transparent bg-mist aria-pressed:border-ink"><img src={img(g.url, 160)} alt="" className="size-full object-cover" /></button></li>)}</ul>}
      </div>
      <div className="min-w-0">
        {p.brand && <p className="text-soft">{p.brand}</p>}
        <h1 className="text-3xl leading-tight font-bold sm:text-4xl">{p.title}</h1>
        {p.rating && <a href="#reviews"><Stars average={p.rating.average} n={p.rating.n} /></a>}
        <p className="mt-3 font-display text-3xl font-bold tabular-nums">{money(v.price)}{p.badge && <span className="ml-3 rounded-full bg-accent px-2.5 py-1 align-middle font-sans text-sm text-on-accent">{p.badge} in your bag</span>}</p>
        <p className="text-sm text-faint">{info.pricesIncludeTax ? `Includes ${info.taxName}` : `${info.taxName} is added at checkout`}</p>
        {p.options.map((o, at) => o.values.length > 0 && <fieldset key={o.name} className="mt-5"><legend className="label">{o.name}: <span className="text-soft">{v.options[at]}</span></legend>
          <div className="flex flex-wrap gap-2">{o.values.map((value) => { const can = p.variants.some((x) => x.options[at] === value && x.stock.state !== 'OUT' && x.options.every((y, i) => i <= at - 1 ? y === v.options[i] : true));
            return <label key={value} className={`chip min-h-11 cursor-pointer has-checked:border-ink has-checked:bg-ink has-checked:text-paper has-focus-visible:outline-2 ${can ? '' : 'text-faint line-through'}`}><input type="radio" className="sr-only" name={o.name} checked={v.options[at] === value} onChange={() => choose(at, value)} />{value}</label>; })}</div></fieldset>)}
        <p className={`mt-5 font-semibold ${out ? 'text-bad' : v.stock.state === 'LOW' ? 'text-accent' : 'text-good'}`} role="status">{stockText(v.stock)}</p>
        <div className="mt-3 hidden md:block">{add}</div>
        <Keep id={p.id} />
        <ul className="mt-5 space-y-3 border-t border-line pt-5 text-sm">
          {info.delivery && <li className="flex gap-3"><Truck aria-hidden className="size-5 shrink-0" /><span>Delivery from {money(info.delivery.from)}{info.delivery.freeAbove != null && `, free above ${money(info.delivery.freeAbove)}`}. <Link to="/help/delivery" className="underline underline-offset-4">Areas and times</Link></span></li>}
          {v.stores.length > 0 && <li className="flex gap-3"><StoreIcon aria-hidden className="size-5 shrink-0" /><span>Collect from a store:{v.stores.map((s) => <span key={s.id} className="block">{s.name}: {stockText(s).toLowerCase()}</span>)}</span></li>}
          {!!p.returnableDays && <li className="flex gap-3"><RotateCcw aria-hidden className="size-5 shrink-0" /><span>Return within {p.returnableDays} days, online or in store.</span></li>}
        </ul>
        {p.story && <div className="mt-6"><h2 className="mb-2 text-xl font-bold">About this piece</h2><p className="max-w-prose whitespace-pre-line">{p.story}</p></div>}
        <p className="mt-4 text-sm text-faint">Code {v.sku}</p>
      </div>
    </div>
    <Reviews p={p} />
    {p.related.length > 0 && <section className="mt-16"><h2 className="mb-5 text-2xl font-bold">You may also like</h2><Grid items={p.related.slice(0, 4)} /></section>}
    <div className="sticky bottom-0 z-30 -mx-4 mt-6 flex items-center gap-4 border-t border-line bg-paper px-4 py-3 md:hidden"><span className="font-bold tabular-nums">{money(v.price)}</span><div className="flex-1">{add}</div></div>
  </div>;
}
/** Keeping a product needs a signed-in shopper; others are asked to sign in. */
function Keep({ id }: { id: number }) {
  const [state, setState] = useState<'no' | 'yes' | 'signin'>('no');
  const save = async () => { try { await api(`/me/wishlist/${id}`, state === 'yes' ? 'DELETE' : 'PUT'); setState(state === 'yes' ? 'no' : 'yes'); } catch (e) { if (e instanceof ApiError) setState('signin'); } };
  return <div className="mt-2"><button onClick={save} aria-pressed={state === 'yes'} className="btn-line w-full"><Heart aria-hidden className={`size-4.5 ${state === 'yes' ? 'fill-accent text-accent' : ''}`} />{state === 'yes' ? 'Saved to your wish list' : 'Save for later'}</button>{state === 'signin' && <p className="note mt-2" role="status"><Link to="/account" className="font-semibold underline">Sign in</Link> to keep a wish list.</p>}</div>;
}
function Reviews({ p }: { p: Product }) {
  const [may, setMay] = useState(false), [sent, setSent] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (signedIn()) api<{ may: boolean }>(`/me/reviews/${p.id}`).then((r) => setMay(r.may)).catch(() => {}); }, [p.id]);
  const send = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); try { await api(`/me/reviews/${p.id}`, 'POST', { rating: Number(f.get('rating')), body: f.get('body') || null }); setSent(true); setMay(false); } catch (x) { setError((x as Error).message); } };
  if (!p.reviews.length && !may && !sent) return null;
  return <section id="reviews" className="mt-16 max-w-2xl"><h2 className="mb-4 text-2xl font-bold">Reviews</h2>
    <ul className="space-y-5">{p.reviews.map((r, i) => <li key={i}><p className="flex flex-wrap items-center gap-x-3"><Stars average={r.rating} /><span className="font-semibold">{r.name}</span><span className="text-sm text-faint">{day(r.createdAt)}</span></p>{r.body && <p>{r.body}</p>}{r.reply && <p className="note mt-2"><span className="font-semibold">The shop: </span>{r.reply}</p>}</li>)}</ul>
    {may && <form onSubmit={send} className="mt-6 space-y-3"><h3 className="text-lg font-semibold">You bought this. How was it?</h3>
      <label className="block"><span className="label">Rating</span><select name="rating" className="field" required defaultValue=""><option value="" disabled>Choose</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} of 5</option>)}</select></label>
      <label className="block"><span className="label">Your words (optional)</span><textarea name="body" className="field" rows={3} maxLength={2000} /></label>
      {error && <p className="alarm" role="alert">{error}</p>}<button className="btn-brand">Send review</button></form>}
    {sent && <p className="note mt-4" role="status">Thank you. Your review appears once the shop has checked it.</p>}
  </section>;
}
