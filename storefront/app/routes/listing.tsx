import { SlidersHorizontal, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ROOMS } from '../lib/rooms';
import { Stage } from '../three/stage';
import { Form, Link, useLoaderData, useLocation, useNavigate, useSearchParams, type LoaderFunctionArgs, type MetaArgs } from 'react-router';
import { Empty, Grid } from '../components/ui';
import { load } from '../lib/api.server';
import { useInfo, useMoney } from '../lib/shop';
import type { Listing } from '../lib/types';

const Wardrobe = lazy(() => import('../three/wardrobe'));
const Rooms = lazy(() => import('../three/rooms'));
const KEYS = ['q', 'brand', 'o', 'min', 'max', 'inStock', 'storeId', 'sort', 'page'];
export async function loader({ request, params }: LoaderFunctionArgs) {
  const from = new URL(request.url).searchParams, q = new URLSearchParams();
  for (const [k, v] of from) if (KEYS.includes(k) && v !== '') q.append(k, v);
  if (params.slug) q.set('category', params.slug);
  return load<Listing>(request, `/products?${q}`);
}
export const meta = ({ loaderData, matches }: MetaArgs<typeof loader>) => { const shop = (matches[0]?.loaderData as any)?.info.name ?? '', c = loaderData?.category; return [{ title: `${c?.name ?? 'Products'} | ${shop}` }, ...(c?.intro ? [{ name: 'description', content: c.intro }] : [])]; };

export default function ListingPage() {
  const list = useLoaderData<typeof loader>(), [params] = useSearchParams(), here = useLocation(), go = useNavigate(), { info } = useInfo(), money = useMoney(), [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [here.pathname]);
  const f = list.facets, q = params.get('q'), category = list.category;
  /** The address of this list with one choice switched. */
  const toggle = (key: string, value: string, single = false) => { const p = new URLSearchParams(params), had = p.getAll(key).includes(value); p.delete('page'); if (single) { if (had) p.delete(key); else p.set(key, value); } else { p.delete(key); for (const v of params.getAll(key)) if (v !== value) p.append(key, v); if (!had) p.append(key, value); } return `${here.pathname}?${p}`; };
  const on = (key: string, value: string) => params.getAll(key).includes(value);
  const chip = (key: string, value: string, label: string, n?: number, single = false) => <li key={`${key}:${value}`}><Link to={toggle(key, value, single)} replace preventScrollReset rel="nofollow" aria-current={on(key, value)} className="chip">{label}{n !== undefined && <span className="opacity-60">{n}</span>}</Link></li>;
  const chosen = [...params].filter(([k]) => ['brand', 'o', 'min', 'max', 'inStock', 'storeId'].includes(k));
  const label = (k: string, v: string) => (k === 'o' ? v.slice(v.indexOf(':') + 1) : k === 'min' ? `From ${money(Number(v))}` : k === 'max' ? `Up to ${money(Number(v))}` : k === 'inStock' ? 'In stock' : k === 'storeId' ? `At ${info.stores.find((s) => String(s.id) === v)?.name ?? 'store'}` : v);
  const title = category?.name ?? (q ? `Results for “${q}”` : 'All products');
  const rooms = category ? category.children : info.categories.filter((c) => !c.parentId);
  const group = 'mb-6', head = 'mb-2 text-base font-semibold';
  const filters = <>
    {rooms.length > 0 && !q && <div className={group}><h2 className={head}>{category ? 'Narrow down' : 'Categories'}</h2><ul className="flex flex-wrap gap-2">{rooms.map((c) => <li key={c.id}><Link to={`/c/${c.slug}`} className="chip">{c.name}</Link></li>)}</ul></div>}
    <div className={group}><h2 className={head}>Availability</h2><ul className="flex flex-wrap gap-2">{chip('inStock', '1', 'In stock', undefined, true)}{info.pickup && info.stores.map((s) => chip('storeId', String(s.id), `At ${s.name}`, undefined, true))}</ul></div>
    {f.options?.map((o) => <div key={o.name} className={group}><h2 className={head}>{o.name}</h2><ul className="flex flex-wrap gap-2">{o.values.map((v) => chip('o', `${o.name}:${v.value}`, v.value, v.n))}</ul></div>)}
    {!!f.brands?.length && <div className={group}><h2 className={head}>Brand</h2><ul className="flex flex-wrap gap-2">{f.brands.map((b) => chip('brand', b.value, b.value, b.n))}</ul></div>}
    {f.price && f.price.max > f.price.min && <div className={group}><h2 className={head}>Price</h2>
      <Form key={here.search} method="get" action={here.pathname} replace className="flex items-end gap-2">
        {[...params].filter(([k]) => !['min', 'max', 'page'].includes(k)).map(([k, v], n) => <input key={n} type="hidden" name={k} value={v} />)}
        <label className="min-w-0 flex-1"><span className="label">From</span><input className="field" type="number" name="min" min={0} step="any" placeholder={String(Math.floor(f.price.min))} defaultValue={params.get('min') ?? ''} /></label>
        <label className="min-w-0 flex-1"><span className="label">To</span><input className="field" type="number" name="max" min={0} step="any" placeholder={String(Math.ceil(f.price.max))} defaultValue={params.get('max') ?? ''} /></label>
        <button className="btn-line px-4">Set</button>
      </Form></div>}
  </>;
  // The walk is for arriving in a room. A link with filters in it means the shopper is looking for something, so there is none.
  // Decided on arrival and then left alone, so choosing a filter further down never moves the page.
  const arrived = useRef<{ slug?: string; walk: boolean }>({ walk: false });
  if (arrived.current.slug !== category?.slug) arrived.current = { slug: category?.slug, walk: !!category && category.scene in ROOMS && ![...params].length && list.items.length > 1 };
  const walk = arrived.current.walk && list.items.length > 0;
  return <>
  {walk && <Room key={category!.slug} list={list} />}
  <div className="wrap pt-6" id="products">
    {category?.parent && <nav aria-label="Breadcrumb" className="text-sm text-soft"><Link to={`/c/${category.parent.slug}`} className="underline underline-offset-4">{category.parent.name}</Link></nav>}
    <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
    {category?.intro && <p className="mt-1 max-w-xl text-soft">{category.intro}</p>}
    {q && list.closest && list.total > 0 && <p className="note mt-3">Nothing matched “{q}” exactly. These are the closest.</p>}
    <div className="mt-4 flex flex-wrap items-center gap-2 border-y border-line py-3">
      <button className="chip lg:hidden" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="filters"><SlidersHorizontal aria-hidden className="size-4" />Filters{chosen.length > 0 && ` (${chosen.length})`}</button>
      <p className="text-sm text-soft" role="status">{list.total} {list.total === 1 ? 'product' : 'products'}</p>
      {chosen.map(([k, v]) => <Link key={k + v} to={toggle(k, v, k !== 'o' && k !== 'brand')} replace preventScrollReset aria-label={`Remove ${label(k, v)}`} className="chip bg-mist">{label(k, v)}<X aria-hidden className="size-3.5" /></Link>)}
      <label className="ml-auto flex items-center gap-2 text-sm">Sort<select className="rounded-full border border-line bg-paper py-1.5 pr-2 pl-3" value={params.get('sort') ?? ''} onChange={(e) => { const p = new URLSearchParams(params); p.delete('page'); if (e.target.value) p.set('sort', e.target.value); else p.delete('sort'); go(`${here.pathname}?${p}`, { replace: true, preventScrollReset: true }); }}>
        <option value="">{q ? 'Best match' : 'Featured'}</option><option value="new">Newest</option><option value="price">Price, low to high</option><option value="-price">Price, high to low</option><option value="rating">Best rated</option></select></label>
    </div>
    <div className="mt-6 lg:grid lg:grid-cols-[15rem_1fr] lg:gap-8">
      <aside id="filters" aria-label="Filters" className={`${open ? 'mb-6 rounded-2xl border border-line p-4' : 'hidden'} lg:mb-0 lg:block lg:border-0 lg:p-0`}>{filters}<button className="btn-brand w-full lg:hidden" onClick={() => setOpen(false)}>Show {list.total} products</button></aside>
      <div>
        {list.items.length ? <Grid items={list.items} eager={4} /> : <Empty title="Nothing here yet" text={chosen.length ? 'No product has all of these choices. Remove one and try again.' : q ? 'Check the spelling, or try a shorter word.' : 'This shelf is empty for now.'} to={chosen.length ? here.pathname + (q ? `?q=${encodeURIComponent(q)}` : '') : '/shop'} action={chosen.length ? 'Clear the filters' : 'See all products'} />}
        {list.pages > 1 && <nav aria-label="Pages" className="mt-10 flex items-center justify-center gap-4">
          {list.page > 1 && <Link className="btn-line" to={`${here.pathname}?${new URLSearchParams([...[...params].filter(([k]) => k !== 'page'), ['page', String(list.page - 1)]])}`}>Previous</Link>}
          <span className="text-sm text-soft">Page {list.page} of {list.pages}</span>
          {list.page < list.pages && <Link className="btn-line" to={`${here.pathname}?${new URLSearchParams([...[...params].filter(([k]) => k !== 'page'), ['page', String(list.page + 1)]])}`}>Next</Link>}
        </nav>}
      </div>
    </div>
  </div>
  </>;
}
function Room({ list }: { list: Listing }) {
  const go = useNavigate(), c = list.category!, { places, dark } = ROOMS[c.scene], open = (slug: string) => void go(`/p/${slug}`);
  const shop = () => document.getElementById('products')!.scrollIntoView({ behavior: 'smooth' });
  return <Stage label={`A walk through ${c.name}`} length={4.5} poster={<div className="walk-only h-full place-items-center bg-mist"><p className="font-display text-3xl font-extrabold">{c.name}</p></div>}
    scene={({ progress }) => <Suspense fallback={null}>{c.scene === 'WARDROBE' ? <Wardrobe progress={progress} items={list.items} open={open} /> : <Rooms scene={c.scene} progress={progress} items={list.items} open={open} />}</Suspense>}
    over={(at, to) => { const now = [...places].reverse().find((s) => at >= s.at - 0.12) ?? places[0]; return <>
      <div className={`pointer-events-none absolute inset-x-4 top-14 text-center ${dark ? 'text-paper' : ''}`}><p className="font-display text-3xl font-extrabold sm:text-5xl">{at < 0.12 ? c.name : now.name}</p><p className={`mt-1 ${dark ? '' : 'text-soft'}`}>{at < 0.12 ? 'Scroll to walk through' : now.line}</p></div>
      <div className="absolute inset-x-0 bottom-3 z-10 flex flex-col items-center gap-2 px-3">
        <button className="btn-brand" onClick={shop}>See all {list.total} pieces</button>
        <ol aria-label="Places in this room" className="flex flex-wrap justify-center gap-2">{places.map((s) => <li key={s.name}><button className={`chip bg-paper ${dark ? 'aria-[current=true]:border-paper!' : ''}`} aria-current={s === now} onClick={() => to(s.at)}>{s.name}</button></li>)}</ol>
      </div>
    </>; }} />;
}
