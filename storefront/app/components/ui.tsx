import { ImageOff, Star } from 'lucide-react';
import { Link } from 'react-router';
import { useMoney } from '../lib/shop';
import { img, srcSet } from '../lib/format';
import type { Card, Picture } from '../lib/types';

export function Photo({ picture, sizes, eager, className = '' }: { picture: Picture | null | undefined; sizes: string; eager?: boolean; className?: string }) {
  return picture ? <img src={img(picture.url, 640)} srcSet={srcSet(picture.url)} sizes={sizes} alt={picture.alt} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} className={`size-full object-cover ${className}`} />
    : <span className={`grid size-full place-items-center text-faint ${className}`}><ImageOff aria-hidden className="size-6" /></span>;
}
export const Stars = ({ average, n }: { average: number; n?: number }) => <span className="inline-flex items-center gap-1 text-sm text-soft"><Star aria-hidden className="size-4 fill-accent text-accent" /><span><span className="sr-only">Rated </span>{average} {n !== undefined && `(${n})`}</span></span>;
export function Price({ price, priceTo }: { price: number; priceTo?: number }) { const m = useMoney(); return <span className="font-semibold tabular-nums">{priceTo !== undefined && priceTo > price ? `From ${m(price)}` : m(price)}</span>; }
export function ProductCard({ p, eager }: { p: Card; eager?: boolean }) {
  return <li className="group min-w-0">
    <Link to={`/p/${p.slug}`} className="block">
      <span className="relative block aspect-4/5 overflow-hidden rounded-2xl bg-mist">
        <Photo picture={p.images[0]} eager={eager} sizes="(min-width: 1024px) 260px, 46vw" className="transition-transform duration-500 ease-out group-hover:scale-[1.03]" />
        {p.badge && <span className="absolute top-3 left-3 rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-on-accent">{p.badge}</span>}
        {!p.inStock && <span className="absolute inset-x-3 bottom-3 rounded-full bg-paper/95 py-1 text-center text-xs font-semibold">Sold out</span>}
      </span>
      <span className="mt-3 block leading-snug font-medium">{p.title}</span>
      <span className="mt-1 flex flex-wrap items-center gap-x-3"><Price price={p.price} priceTo={p.priceTo} />{p.rating && <Stars average={p.rating.average} n={p.rating.n} />}</span>
      {p.choices.length > 0 && <span className="block text-sm text-faint">{p.choices.map((c) => `${c.n} ${c.name.toLowerCase()}${c.name.toLowerCase().endsWith('s') ? '' : 's'}`).join(', ')}</span>}
    </Link>
  </li>;
}
export const Grid = ({ items, eager = 0 }: { items: Card[]; eager?: number }) => <ul className="grid grid-cols-2 gap-x-3 gap-y-8 sm:gap-x-5 md:grid-cols-3 lg:grid-cols-4">{items.map((p, i) => <ProductCard key={p.id} p={p} eager={i < eager} />)}</ul>;
export const Empty = ({ title, text, to = '/shop', action = 'See all products' }: { title: string; text: string; to?: string; action?: string }) => <div className="wrap py-20 text-center"><h1 className="text-2xl font-semibold">{title}</h1><p className="mx-auto mt-2 max-w-md text-soft">{text}</p><Link to={to} className="btn-brand mt-6">{action}</Link></div>;
