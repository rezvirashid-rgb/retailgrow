import { MapPin, Search, ShoppingBag, UserRound, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Form, Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../lib/api';
import { ViewSwitch } from '../three/stage';
import { countryName, img } from '../lib/format';
import { useBag, useInfo, useMoney } from '../lib/shop';
import type { Card } from '../lib/types';

function SearchBox() {
  const [params] = useSearchParams(), here = useLocation(), go = useNavigate(), money = useMoney(), id = useId();
  const [q, setQ] = useState(params.get('q') ?? ''), [open, setOpen] = useState(false), [active, setActive] = useState(-1);
  const [found, setFound] = useState<{ products: Card[]; categories: { name: string; slug: string; n: number }[] } | null>(null);
  useEffect(() => { setOpen(false); setQ(here.pathname === '/search' ? params.get('q') ?? '' : ''); }, [here.pathname, here.search]);
  useEffect(() => { const t = q.trim(); if (t.length < 2 || !open) return void setFound(null); let live = true; const timer = setTimeout(() => api(`/suggest?q=${encodeURIComponent(t.slice(0, 60))}`).then((r) => { if (live) { setFound(r); setActive(-1); } }).catch(() => {}), 180); return () => { live = false; clearTimeout(timer); }; }, [q, open]);
  const links = found ? [...found.categories.map((c) => `/c/${c.slug}`), ...found.products.map((p) => `/p/${p.slug}`)] : [], shown = open && !!found && links.length > 0;
  const key = (e: React.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); if (!shown) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length); } if (e.key === 'Enter' && active >= 0) { e.preventDefault(); go(links[active]); setOpen(false); } };
  const row = (n: number) => ({ id: `${id}-${n}`, role: 'option' as const, 'aria-selected': n === active, className: 'flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-mist aria-selected:bg-mist' });
  return <Form action="/search" role="search" className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
    <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-faint" />
    <input type="search" name="q" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={key} autoComplete="off" enterKeyHint="search" placeholder="Search the shop" aria-label="Search by name, brand or code" role="combobox" aria-expanded={shown} aria-controls={id} aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined} className="h-11 w-full rounded-full bg-mist pr-4 pl-11" />
    {shown && <ul id={id} role="listbox" aria-label="Suggestions" className="absolute inset-x-0 top-13 z-40 max-h-[70vh] overflow-auto rounded-2xl border border-line bg-paper p-2 shadow-xl">
      {found!.categories.map((c, n) => <li key={c.slug} {...row(n)}><Link tabIndex={-1} to={`/c/${c.slug}`} className="flex w-full justify-between"><span className="font-medium">{c.name}</span><span className="text-faint">{c.n} items</span></Link></li>)}
      {found!.products.map((p, n) => <li key={p.id} {...row(n + found!.categories.length)}><Link tabIndex={-1} to={`/p/${p.slug}`} className="flex w-full items-center gap-3"><span className="size-11 shrink-0 overflow-hidden rounded-lg bg-mist">{p.images[0] && <img src={img(p.images[0].url, 160)} alt="" className="size-full object-cover" />}</span><span className="min-w-0 flex-1 truncate">{p.title}</span><span className="tabular-nums">{money(p.price)}</span></Link></li>)}
    </ul>}
  </Form>;
}

export function Frame({ children }: { children: ReactNode }) {
  const { info } = useInfo(), bag = useBag(), here = useLocation(), [note, setNote] = useState(false), seen = useRef(0), main = useRef<HTMLElement>(null);
  useEffect(() => { if (bag.added === seen.current) return; seen.current = bag.added; setNote(true); const t = setTimeout(() => setNote(false), 6000); return () => clearTimeout(t); }, [bag.added]);
  useEffect(() => { setNote(false); api('/hits', 'POST', { kind: here.pathname === '/checkout' ? 'CHECKOUT' : 'VISIT' }).catch(() => {}); }, [here.pathname === '/checkout']);
  const quiet = here.pathname === '/checkout', tab = 'shrink-0 border-b-2 border-transparent py-2.5 text-sm font-medium text-soft hover:text-ink aria-[current=page]:border-brand aria-[current=page]:text-ink';
  return <>
    <a href="#main" onClick={() => main.current?.focus()} className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-paper focus:px-4 focus:py-2">Skip to content</a>
    {info.announcement && !quiet && <p className="bg-brand px-4 py-2 text-center text-sm text-on-brand">{info.announcement}</p>}
    {!info.open && <p className="bg-accent px-4 py-2 text-center text-sm font-semibold text-on-accent">Preview. Customers cannot see or buy from this shop yet.</p>}
    <header className="border-b border-line">
      <div className="wrap flex flex-wrap items-center gap-x-6 gap-y-3 py-3">
        <Link to="/" className="flex min-w-0 items-center gap-2.5 font-display text-xl font-bold">{info.logo ? <img src={img(info.logo, 160)} alt="" className="h-9 w-auto max-w-28 object-contain" /> : <span aria-hidden className="door block h-8 w-6 bg-brand" />}<span className="truncate">{info.name}</span></Link>
        {!quiet && <div className="order-last w-full md:order-none md:w-auto md:flex-1"><SearchBox /></div>}
        <nav aria-label="Your account and bag" className="ml-auto flex items-center gap-1">
          <Link to="/account" className="grid size-11 place-items-center rounded-full hover:bg-mist" aria-label="Your account"><UserRound aria-hidden className="size-5.5" /></Link>
          <Link to="/bag" data-bag className="relative grid size-11 place-items-center rounded-full hover:bg-mist" aria-label={`Bag, ${bag.count} items`}><ShoppingBag aria-hidden className="size-5.5" />{bag.count > 0 && <span className="absolute top-0.5 right-0 min-w-5 rounded-full bg-accent px-1 text-center text-xs font-bold text-on-accent">{bag.count}</span>}</Link>
        </nav>
      </div>
      {!quiet && <nav aria-label="Categories" className="wrap flex gap-6 overflow-x-auto [scrollbar-width:none]"><NavLink to="/shop" className={tab}>All</NavLink>{info.categories.filter((c) => !c.parentId).map((c) => <NavLink key={c.id} to={`/c/${c.slug}`} className={tab}>{c.name}</NavLink>)}</nav>}
    </header>
    <main id="main" ref={main} tabIndex={-1} className="min-h-[60vh] outline-none">{children}</main>
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      {note && <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-ink py-2 pr-2 pl-5 text-paper shadow-xl"><span>Added to your bag</span><Link to="/bag" className="btn min-h-9 bg-paper px-4 text-ink">View bag</Link><button onClick={() => setNote(false)} aria-label="Close" className="grid size-9 place-items-center rounded-full"><X aria-hidden className="size-4" /></button></div>}
    </div>
    <footer className="mt-20 border-t border-line bg-mist">
      <div className="wrap grid gap-8 py-10 text-sm sm:grid-cols-3">
        <div><h2 className="text-lg font-semibold">{info.name}</h2>{info.tagline && <p className="text-soft">{info.tagline}</p>}{Object.values(info.contact).filter(Boolean).map((v) => <p key={v} className="break-words text-soft">{v}</p>)}</div>
        {info.stores.length > 0 && <div><h2 className="text-lg font-semibold">Visit us</h2><ul className="space-y-2 text-soft">{info.stores.map((s) => <li key={s.id} className="flex gap-2"><MapPin aria-hidden className="mt-1 size-4 shrink-0" /><span>{s.name}{s.address && <><br />{s.address}</>}{s.phone && <><br />{s.phone}</>}</span></li>)}</ul></div>}
        <div><h2 className="text-lg font-semibold">Help</h2><ul className="space-y-1">{Object.entries({ delivery: 'Delivery', returns: 'Returns', about: 'About us', privacy: 'Privacy', terms: 'Terms' }).filter(([k]) => info.policies[k] || k === 'delivery').map(([k, v]) => <li key={k}><Link to={`/help/${k}`} className="text-soft underline-offset-4 hover:underline">{v}</Link></li>)}</ul>
          {info.countries.length > 1 && <ul aria-label="Choose a country" className="mt-4 flex flex-wrap gap-2">{info.countries.map((c) => <li key={c.country}><a href={c.url} aria-current={c.here} className="chip bg-paper">{countryName(c.country)}, {c.currency}</a></li>)}</ul>}
          <ViewSwitch className="mt-4" /></div>
      </div>
    </footer>
  </>;
}
