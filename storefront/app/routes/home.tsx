import { Store as StoreIcon, Truck } from 'lucide-react';
import { Link, type MetaArgs } from 'react-router';
import { Grid, Photo } from '../components/ui';
import { useInfo, useMoney } from '../lib/shop';

export const meta = ({ matches }: MetaArgs) => { const r = matches[0]?.loaderData as any; return r ? [{ title: r.info.name }, { name: 'description', content: r.info.tagline ?? `Shop online at ${r.info.name}` }] : []; };
export default function Home() {
  const { info } = useInfo(), money = useMoney(), rooms = info.categories.filter((c) => !c.parentId);
  return <>
    <section className="wrap pt-8 sm:pt-12">
      <h1 className="max-w-3xl text-4xl leading-[1.05] font-extrabold tracking-tight sm:text-6xl">{info.tagline ?? `Step into ${info.name}`}</h1>
      {/* One doorway per room, standing on the same floor. */}
      <ul className="-mx-4 mt-8 flex snap-x scroll-px-4 items-end gap-3 overflow-x-auto border-b-4 border-ink px-4 sm:mx-0 sm:gap-5 sm:px-0">
        {rooms.map((c, n) => <li key={c.id} className="w-[58%] max-w-72 shrink-0 snap-start sm:w-auto sm:flex-1 sm:shrink sm:basis-0 sm:min-w-44">
          <Link to={`/c/${c.slug}`} className="group block">
            <span className="door relative block aspect-3/5 overflow-hidden bg-brand">
              {c.covers[0] && <Photo picture={c.covers[0]} eager={n < 3} sizes="(min-width: 640px) 280px, 60vw" className="transition-transform duration-700 ease-out group-hover:scale-105" />}
              <span className="absolute inset-x-0 bottom-0 bg-brand px-4 py-3 text-on-brand"><span className="block font-display text-xl leading-tight font-bold">{c.name}</span><span className="text-sm opacity-85">{c.count} {c.count === 1 ? 'item' : 'items'}</span></span>
            </span>
          </Link>
        </li>)}
      </ul>
      <ul className="flex flex-wrap gap-x-8 gap-y-2 py-4 text-sm text-soft">
        {info.delivery && <li className="flex items-center gap-2"><Truck aria-hidden className="size-4.5" />Delivery from {money(info.delivery.from)}{info.delivery.freeAbove != null && `, free above ${money(info.delivery.freeAbove)}`}</li>}
        {info.pickup && <li className="flex items-center gap-2"><StoreIcon aria-hidden className="size-4.5" />Collect from {info.stores.length === 1 ? info.stores[0].name : `${info.stores.length} stores`}</li>}
        {info.offers.map((o) => <li key={o.name} className="font-semibold text-ink">{o.name}{o.minBasket && ` on bags above ${money(o.minBasket)}`}</li>)}
      </ul>
    </section>
    <section className="wrap mt-10"><h2 className="mb-5 text-2xl font-bold">Picked for you</h2><Grid items={info.featured.slice(0, 8)} /></section>
    {info.newest.length > 4 && <section className="wrap mt-14"><h2 className="mb-5 text-2xl font-bold">Just arrived</h2><Grid items={info.newest.slice(0, 8)} /></section>}
    {!info.featured.length && <p className="wrap py-10 text-soft">The shelves are being filled. Please come back soon.</p>}
  </>;
}
