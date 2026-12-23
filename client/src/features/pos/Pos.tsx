import { D } from '@rf/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Barcode, ChevronRight, Minus, PauseCircle, Percent, Plus, ReceiptText, ScanLine, ShoppingBag, UserRound, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router';
import { useSession, type Store } from '@/app/session';
import { Mark } from '@/components/brand';
import { toast } from '@/components/overlay';
import { Alert, Button, Empty, errorText, Failed, IconButton, LinkButton, Skeleton } from '@/components/ui';
import { api, ApiError, remember } from '@/services/api';
import { cx } from '@/utils/cx';
import { count, money } from '@/utils/format';
import { cartRequest, useCart, type Cart, type Category, type Discount, type Line, type Sellable } from './cart';
import { BuyerDialog, CustomerDialog, DiscountDialog, HeldDialog, LineDialog, OrderDialog } from './dialogs';
import { localQuote, localSearch, type Rights } from './offline';
import { Payment } from './Payment';
import { useTill, type Terminal } from './till';
import { OfflineBadge, OfflineDialog, useOffline, type Offline } from './use-offline';
import { OpenShift, ShiftDialog, type Shift } from './Shift';

export interface Quote {
  currency: string; items: { variantId: number; quantity: string; listPrice: string; unitPrice: string; available: string | null; discount: string; tax: string; total: string }[]; offers: { id: number; code: string; name: string; amount: string }[];
  subtotal: string; discount: string; tax: string; taxSummary: { label: string; rate: string; amount: string }[]; roundOff: string; total: string; cashTotal: string; needsApproval: string[]; exempt: boolean; buyerDetailsRequired: boolean;
}

/** Everything a till needs before the first sale: a store, a terminal and an open shift. */
export function Pos() {
  const { me, storeId, setStoreId, can } = useSession(), sellIn = me.stores.filter((s) => can('pos.sell', s.id)), store = sellIn.find((s) => s.id === storeId);
  const { query: terminals, usable, till, pick } = useTill(store?.id);
  const shift = useQuery({ queryKey: ['shift', till?.id], queryFn: () => remember(`shift.${till!.id}`, () => api.get<Shift | null>('/shifts/current', { terminalId: till!.id })), enabled: !!till });
  if (!sellIn.length) return <Setup title="You cannot sell"><p className="text-soft">Your role does not include selling. Ask an administrator to check your access.</p></Setup>;
  if (!store) return <Setup title="Which store are you in?"><Choices items={sellIn.map((s) => ({ id: s.id, title: s.name, note: `${s.country.name}, ${s.currencyCode}` }))} onPick={setStoreId} /></Setup>;
  if (terminals.error) return <Setup title={store.name}><Failed error={terminals.error} onRetry={() => void terminals.refetch()} /></Setup>;
  if (!usable) return <Setup title={store.name}><Skeleton className="h-32" /></Setup>;
  if (!usable.length) return <Setup title="No till here yet"><p className="text-soft">Add a till to {store.name} in the store settings.</p></Setup>;
  if (!till) return <Setup title="Which till is this?"><Choices items={usable.map((t) => ({ id: t.id, title: t.name, note: t.code }))} onPick={pick} /></Setup>;
  if (shift.error) return <Setup title={till.name}><Failed error={shift.error} onRetry={() => void shift.refetch()} /></Setup>;
  if (shift.isPending) return <Setup title={till.name}><Skeleton className="h-32" /></Setup>;
  const swap = usable.length > 1 && <Button variant="quiet" className="mt-3 w-full" onClick={() => pick(null)}>Use a different till</Button>;
  if (!shift.data) return <Setup title={`Open ${till.name}`} note={store.name}><OpenShift terminalId={till.id} store={store} />{swap}</Setup>;
  if (!shift.data.mine && !can('shifts.manage', store.id)) return <Setup title={`${till.name} is in use`} note={store.name}><p className="text-soft">{shift.data.userName} has a shift open here. They need to close it first.</p>{swap}</Setup>;
  return <Sell key={till.id} store={store} till={till} shift={shift.data} />;
}
const Setup = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => <main className="grid min-h-dvh place-items-center bg-plane p-4"><div className="w-full max-w-sm"><Mark className="mb-5 size-10" /><h1 className="font-display text-2xl font-semibold tracking-[-0.025em]">{title}</h1>{note && <p className="mt-1 text-soft">{note}</p>}<div className="card mt-5 p-5">{children}</div><LinkButton to="/" variant="quiet" icon={ArrowLeft} className="mt-4">Back to the dashboard</LinkButton></div></main>;
const Choices = ({ items, onPick }: { items: { id: number; title: string; note: string }[]; onPick: (id: number) => void }) => <ul className="-m-2">{items.map((i) => <li key={i.id}><button type="button" onClick={() => onPick(i.id)} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-hover"><span className="flex-1"><span className="block font-semibold">{i.title}</span><span className="block text-xs text-soft">{i.note}</span></span><ChevronRight className="size-4 text-faint" aria-hidden /></button></li>)}</ul>;

type Open = 'order' | 'customer' | 'discount' | 'buyer' | 'held' | 'shift' | 'offline' | 'pay' | { line: number } | null;
const discountText = (d: Discount, store: Store) => (d.type === 'PERCENT' ? `${Number(d.value)}% off` : `${money(d.value, store.country.currency)} off`);
function Sell({ store, till, shift }: { store: Store; till: Terminal; shift: Shift }) {
  const { can } = useSession(), go = useNavigate(), { cart, add, edit, remove, change, replace, clear } = useCart(till.id), fmt = store.country.currency, [open, setOpen] = useState<Open>(null), [selected, setSelected] = useState(-1), [side, setSide] = useState(false);
  const box = useRef<HTMLInputElement>(null), off = useOffline(store, till), alone = !off.connected && off.ready, may = useMemo<Rights>(() => ({ boss: can('pos.approve', store.id), discount: can('pos.discount', store.id), override: can('pos.price_override', store.id) }), [can, store.id]), price = async (c: Cart): Promise<Quote> => { if (alone) return localQuote(await off.kit(), c, may); try { return await api.post<Quote>('/sales/quote', cartRequest(c), undefined, undefined, 8000); } catch (e) { if (off.ready && e instanceof ApiError && e.status === 0) return localQuote(await off.kit(), c, may); throw e; } };
  const body = useMemo(() => cartRequest(cart), [cart]), filled = cart.items.length > 0;
  const q = useQuery({ queryKey: ['quote', store.id, body, alone], queryFn: () => price(cart), enabled: filled, placeholderData: keepPreviousData, staleTime: 0, gcTime: 0, retry: (n, e) => n < 2 && e instanceof ApiError && (e.status === 0 || e.status >= 500) });
  const fresh = filled && !q.isPlaceholderData && !q.error && !!q.data, quote = filled && !q.error ? q.data : undefined, short = fresh ? cart.items.filter((i, n) => { const a = q.data!.items[n]?.available; return a != null && cart.items.filter((x) => x.variantId === i.variantId).reduce((s, x) => s + Number(x.quantity), 0) > Number(a); }) : [];
  const units = cart.items.reduce((n, i) => n + (Number.isInteger(Number(i.quantity)) ? Number(i.quantity) : 1), 0), done = () => { setOpen(null); setSide(false); setTimeout(() => box.current?.focus()); };
  const put = (v: Sellable) => { if (v.price === null) return toast(`${v.title} has no price in this store`, true); if (!alone && v.trackStock && Number(v.available) <= 0) return toast(`${v.title} is out of stock`, true); add(v); setSelected(-1); };
  const pay = () => { if (!fresh || short.length) return; setOpen(quote!.buyerDetailsRequired && !(cart.buyer?.name && cart.buyer.address) ? 'buyer' : 'pay'); };
  const at = selected >= 0 && selected < cart.items.length ? selected : cart.items.length - 1;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (open || e.ctrlKey || e.metaKey || e.altKey) return;
      const typing = e.target instanceof HTMLInputElement && e.target.value !== '', line = cart.items[at];
      const act: Record<string, () => void> = { F2: () => box.current?.focus(), F4: () => setOpen('customer'), F6: () => filled && setOpen('discount'), F8: () => setOpen('held'), F9: pay };
      if (!typing && line) Object.assign(act, { ArrowDown: () => setSelected(Math.min(at + 1, cart.items.length - 1)), ArrowUp: () => setSelected(Math.max(at - 1, 0)), '+': () => edit(at, { quantity: String(Number(line.quantity) + 1) }), '-': () => (Number(line.quantity) > 1 ? edit(at, { quantity: String(Number(line.quantity) - 1) }) : remove(at)), Delete: () => remove(at) });
      if (act[e.key]) { e.preventDefault(); act[e.key](); return; }
      // A scanner types like a keyboard, so its first character moves the cursor to the search box.
      if (e.key.length === 1 && /[\w]/.test(e.key) && !(e.target instanceof HTMLInputElement)) box.current?.focus();
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  });
  return (
    <div className="flex h-dvh flex-col bg-plane">
      <header className="flex h-14 shrink-0 items-center gap-2 px-3 sm:px-4">
        <Link to="/" aria-label="Back to the dashboard" title="Back to the dashboard" className="grid size-10 place-items-center rounded-md hover:bg-hover"><ArrowLeft className="size-[1.125rem]" aria-hidden /></Link>
        <h1 className="min-w-0 truncate font-display text-lg font-semibold tracking-[-0.015em]">{store.name}</h1>
        <OfflineBadge off={off} onOpen={() => setOpen('offline')} />
        <div className="ml-auto flex items-center gap-1.5"><Button variant="quiet" icon={PauseCircle} onClick={() => setOpen('held')}><span className="max-sm:sr-only">On hold</span><Key k="F8" /></Button><Button variant="quiet" icon={ReceiptText} onClick={() => setOpen('shift')}><span className="max-sm:sr-only">Till {till.code}</span></Button></div>
      </header>
      <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 px-3 pb-3 sm:px-4 sm:pb-4 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <Finder box={box} store={store} off={off} alone={alone} onAdd={put} className={cx(side && 'max-lg:hidden')} />
        <section aria-label="Current sale" className={cx('card min-h-0 flex-col overflow-hidden lg:flex', side ? 'flex' : 'hidden')}>
          <div className="flex items-center gap-1 border-b border-line p-2">
            <button type="button" onClick={() => setOpen('customer')} className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 text-left font-semibold hover:bg-hover"><UserRound className="size-4 shrink-0 text-brand-text" aria-hidden /><span className="min-w-0 flex-1 truncate">{cart.customer?.name ?? 'Add customer'}{cart.customer?.phone && <span className="num block text-xs font-normal text-soft">{cart.customer.phone}</span>}</span><Key k="F4" /></button>
            {cart.customer && <IconButton label="Remove customer" icon={X} onClick={() => change(() => ({ customer: null }))} />}
          </div>
          {filled ? <div className="min-h-0 flex-1 overflow-y-auto p-2"><ol>{cart.items.map((i, n) => <CartLine key={`${i.variantId}-${n}`} line={i} store={store} total={quote?.items[n]?.variantId === i.variantId ? lineTotal(quote.items[n], store) : undefined} short={short.includes(i) ? q.data!.items[n].available : null} active={n === at} onSelect={() => { setSelected(n); setOpen({ line: n }); }} onQuantity={(v) => (v > 0 ? edit(n, { quantity: String(v) }) : remove(n))} />)}</ol><Together cart={cart} store={store} onAdd={put} /></div>
            : <Empty className="flex-1 justify-center" icon={ShoppingBag} title="Ready for the next sale">Scan a barcode, or choose an item.</Empty>}
          {filled && <div className="border-t border-line bg-sunken/60 px-4 pt-3 pb-4">
            {q.error && <div className="mb-3"><Alert tone="bad" action={cart.coupons.length && (q.error as ApiError).code === 'COUPON_REJECTED' ? <Button size="sm" onClick={() => change(() => ({ coupons: [] }))}>Remove coupons</Button> : <Button size="sm" onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Alert></div>}
            <div className="mb-2 flex flex-wrap gap-1.5"><Button size="sm" icon={Percent} onClick={() => setOpen('discount')}>Discount or coupon<Key k="F6" /></Button><Button size="sm" onClick={() => setOpen('buyer')}>{cart.buyer?.name ? `Invoice to ${cart.buyer.name}` : 'Buyer details'}</Button>{can('orders.write', store.id) && <Button size="sm" disabled={!fresh || short.length > 0} onClick={() => setOpen(cart.customer ? 'order' : 'customer')} title={cart.customer ? undefined : 'Choose the customer first'}>Save as order</Button>}</div>
            <dl className={cx('space-y-1 transition-opacity', q.isPlaceholderData && 'opacity-50')}>
              <Sum k="Subtotal" v={quote && money(quote.subtotal, fmt)} />
              {quote?.offers.map((o) => <Sum key={o.id} k={o.name} v={`− ${money(o.amount, fmt)}`} onRemove={cart.coupons.includes(o.code) ? () => change((c) => ({ coupons: c.coupons.filter((x) => x !== o.code) })) : undefined} />)}
              {cart.orderDiscount && <Sum k={`Sale discount, ${discountText(cart.orderDiscount, store)}`} v="" onRemove={() => change(() => ({ orderDiscount: null }))} />}
              {quote && Number(quote.discount) > 0 && <Sum k="Total discount" v={`− ${money(quote.discount, fmt)}`} />}
              {quote?.taxSummary.map((t) => <Sum key={t.label + t.rate} k={`${store.country.pricesIncludeTax ? 'Includes ' : ''}${t.label} ${Number(t.rate)}%`} v={money(t.amount, fmt)} />)}
              {quote?.exempt && <Sum k="Tax exempt customer" v="" />}{quote && Number(quote.roundOff) !== 0 && <Sum k="Rounding" v={money(quote.roundOff, fmt)} />}
            </dl>
            {short.length > 0 && <div className="mt-3"><Alert tone="warn">There is not enough stock for {short[0].title}. Lower the quantity to continue.</Alert></div>}
            <button type="button" onClick={pay} disabled={!fresh || short.length > 0} className="mt-3 flex h-16 w-full items-center justify-between rounded-lg bg-brand px-5 text-on-brand transition-colors hover:bg-brand-hover disabled:opacity-60"><span className="flex items-center gap-2 text-lg font-semibold">Pay<Key k="F9" onBrand /></span><span className="num text-2xl font-semibold tracking-[-0.02em]" aria-live="polite">{quote ? money(quote.total, fmt) : '…'}</span></button>
          </div>}
        </section>
      </main>
      <div className="flex gap-2 border-t border-line bg-surface p-3 lg:hidden"><Button size="lg" variant={side ? 'secondary' : 'primary'} className="flex-1 justify-between" onClick={() => setSide(!side)}>{side ? 'Back to items' : <><span>View sale ({units})</span><span className="num">{quote ? money(quote.total, fmt) : ''}</span></>}</Button></div>
      {open === 'customer' && <CustomerDialog onClose={done} onPick={(customer) => { change(() => ({ customer })); setOpen(null); }} />}
      {open === 'discount' && <DiscountDialog cart={cart} store={store} check={price} onSave={(p) => { change(() => p); setOpen(null); }} onClose={() => setOpen(null)} />}
      {open === 'buyer' && <BuyerDialog cart={cart} store={store} required={!!quote?.buyerDetailsRequired} onSave={(buyer) => { change(() => ({ buyer })); setOpen(null); }} onClose={() => setOpen(null)} />}
      {open === 'order' && quote && <OrderDialog cart={cart} store={store} reasons={quote.needsApproval} onClose={() => setOpen(null)} onSaved={(id, number) => { clear(); done(); toast(`Order ${number} saved`); if (can('orders.read', store.id)) void go(`/orders/${id}`); }} />}
      {open === 'held' && <HeldDialog cart={cart} storeId={store.id} onClose={() => setOpen(null)} onHeld={() => { clear(); done(); }} onResume={(c: Cart) => { replace(c); done(); }} />}
      {open === 'shift' && <ShiftDialog shift={shift} store={store} unsent={off.waiting.filter((s) => s.state !== 'SENT').length} onClose={() => setOpen(null)} />}
      {open === 'offline' && <OfflineDialog off={off} store={store} onClose={() => setOpen(null)} />}
      {open === 'pay' && quote && <Payment cart={cart} quote={quote} off={off} alone={alone} may={may} store={store} terminalId={till.id} onClose={() => setOpen(null)} onSold={() => { clear(); done(); }} />}
      {open && typeof open === 'object' && cart.items[open.line] && <LineDialog line={cart.items[open.line]} store={store} onClose={() => setOpen(null)} onSave={(p) => { edit(open.line, p); setOpen(null); }} onRemove={() => { remove(open.line); setOpen(null); }} />}
    </div>
  );
}
const Key = ({ k, onBrand }: { k: string; onBrand?: boolean }) => <kbd aria-hidden className={cx('rounded px-1.5 py-px font-sans text-2xs font-semibold max-lg:hidden', onBrand ? 'bg-white/20 dark:bg-black/15' : 'border border-line bg-sunken text-soft')}>{k}</kbd>;
const Sum = ({ k, v, onRemove }: { k: string; v?: string; onRemove?: () => void }) => <div className="flex items-center justify-between gap-3 text-soft"><dt className="flex min-w-0 items-center gap-1"><span className="truncate">{k}</span>{onRemove && <button type="button" aria-label={`Remove ${k}`} onClick={onRemove} className="grid size-6 place-items-center rounded hover:bg-hover hover:text-text"><X className="size-3.5" aria-hidden /></button>}</dt><dd className="num font-medium text-text">{v ?? '…'}</dd></div>;
/** Where tax is added at the end, lines show the amount before it, so they add up to the subtotal. */
const lineTotal = (i: Quote['items'][number], store: Store) => (store.country.pricesIncludeTax ? i.total : D(i.total).minus(i.tax).toString());
function CartLine({ line, store, total, short, active, onSelect, onQuantity }: { line: Line; store: Store; total?: string; short: string | null; active: boolean; onSelect: () => void; onQuantity: (n: number) => void }) {
  const n = Number(line.quantity), fmt = store.country.currency, step = 'grid size-8 place-items-center rounded-md border border-line-strong bg-surface hover:bg-hover';
  return (
    <li className={cx('flex items-center gap-2 rounded-lg p-2', active && 'bg-brand-soft/60')} aria-current={active || undefined}>
      <button type="button" onClick={onSelect} className="min-w-0 flex-1 text-left" title="Change price, quantity or discount"><span className="block truncate font-semibold">{line.title}</span><span className="num block truncate text-xs text-soft">{line.name && `${line.name}, `}{money(line.unitPrice ?? line.price, fmt)}{line.unitPrice != null && ' (changed)'}{line.discount && `, ${discountText(line.discount, store)}`}</span>{short !== null && <span className="block text-xs font-semibold text-bad-text">Only {count(short)} in stock</span>}</button>
      <div className="flex items-center gap-1"><button type="button" aria-label={n > 1 ? `One less ${line.title}` : `Remove ${line.title}`} className={step} onClick={() => onQuantity(n - 1)}><Minus className="size-3.5" aria-hidden /></button><span className="num w-8 text-center font-semibold">{count(n)}</span><button type="button" aria-label={`One more ${line.title}`} className={step} onClick={() => onQuantity(n + 1)}><Plus className="size-3.5" aria-hidden /></button></div>
      <span className="num w-24 text-right font-semibold">{total === undefined ? '…' : money(total, fmt)}</span>
    </li>
  );
}
/** Sits under the sale, so the item grid never moves while someone is tapping it. */
function Together({ cart, store, onAdd }: { cart: Cart; store: Store; onAdd: (v: Sellable) => void }) {
  const ids = [...new Set(cart.items.map((i) => i.variantId))].sort((a, b) => a - b).slice(0, 50).join(',');
  const q = useQuery({ queryKey: ['pos-together', store.id, ids], queryFn: () => api.get<Sellable[]>('/pos/together', { ids }), placeholderData: keepPreviousData, staleTime: 60_000 }), items = q.data?.filter((v) => !cart.items.some((i) => i.variantId === v.variantId) && !(v.trackStock && Number(v.available) <= 0)).slice(0, 3);
  if (!items?.length) return null;
  return <div className="mt-3 px-2"><h2 className="mb-1.5 text-xs font-semibold text-soft">Often bought together</h2><ul className="space-y-1.5">{items.map((v) => <li key={v.variantId}><button type="button" onClick={() => onAdd(v)} className="flex h-10 w-full items-center gap-2 rounded-md border border-dashed border-line-strong px-3 text-left hover:border-brand hover:bg-hover"><Plus className="size-3.5 shrink-0 text-brand-text" aria-hidden /><span className="min-w-0 flex-1 truncate font-medium">{v.title}{v.name && <span className="font-normal text-soft">, {v.name}</span>}</span><span className="num font-semibold">{money(v.price, store.country.currency)}</span></button></li>)}</ul></div>;
}
function Finder({ box, store, off, alone, onAdd, className }: { box: RefObject<HTMLInputElement | null>; store: Store; off: Offline; alone: boolean; onAdd: (v: Sellable) => void; className?: string }) {
  const [text, setText] = useState(''), [category, setCategory] = useState<number | null>(null), [looking, setLooking] = useState(false), search = useDeferredValue(text.trim());
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => remember('categories', () => api.get<Category[]>('/categories')), staleTime: 5 * 60_000 });
  const find = async (search: string, categoryId: number | null, signal?: AbortSignal) => (alone ? localSearch(await off.kit(), search, categoryId) : api.get<{ exact: boolean; items: Sellable[] }>('/pos/products', { search: search || undefined, categoryId: categoryId ?? undefined }, signal).catch(async (e) => { if (off.ready && e instanceof ApiError && e.status === 0) return localSearch(await off.kit(), search, categoryId); throw e; }));
  const items = useQuery({ queryKey: ['pos-items', store.id, search, category, alone], queryFn: ({ signal }) => find(search, category, signal), placeholderData: keepPreviousData, staleTime: 15_000 });
  const chips = categories.data?.filter((c) => c.parentId === null) ?? [];
  // Enter looks the code up at once instead of waiting for the list, so fast scans are never lost or doubled.
  async function enter() {
    const code = text.trim(); if (!code) return; setText(''); setLooking(true);
    try { const r = await find(code, null); if (r.exact || r.items.length === 1) onAdd(r.items[0]); else { setText((t) => t || code); if (!r.items.length) toast(`Nothing matches “${code}”`, true); } }
    catch (e) { setText((t) => t || code); toast(errorText(e), true); } finally { setLooking(false); }
  }
  return (
    <section aria-label="Items" className={cx('flex min-h-0 min-w-0 flex-col', className)}>
      <form onSubmit={(e) => { e.preventDefault(); void enter(); }} className="relative shrink-0"><ScanLine className={cx('pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-brand-text', looking && 'animate-pulse')} aria-hidden /><input ref={box} autoFocus aria-label="Scan or search items" placeholder="Scan a barcode or search items" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} className="field h-14 pl-12 text-base" />{text ? <IconButton label="Clear search" icon={X} className="absolute top-2 right-2" onClick={() => { setText(''); box.current?.focus(); }} /> : <span className="absolute top-1/2 right-4 -translate-y-1/2"><Key k="F2" /></span>}</form>
      {chips.length > 0 && <div role="radiogroup" aria-label="Category" className="flex shrink-0 gap-1.5 overflow-x-auto py-3">{[{ id: null, name: 'All items' }, ...chips].map((c) => <button key={c.id ?? 0} type="button" role="radio" aria-checked={category === c.id} onClick={() => setCategory(c.id)} className={cx('h-9 shrink-0 rounded-full px-4 font-semibold transition-colors', category === c.id ? 'bg-brand text-on-brand' : 'bg-surface text-soft ring-1 ring-line ring-inset hover:text-text')}>{c.name}</button>)}</div>}
      <div className={cx('min-h-0 flex-1 overflow-y-auto pb-1', !chips.length && 'pt-3')}>
        {items.error ? <Failed error={items.error} onRetry={() => void items.refetch()} /> : !items.data ? <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div> : !items.data.items.length ? <Empty icon={Barcode} title="No items found">{search ? 'Check the spelling, or scan the barcode.' : 'This category has nothing to sell yet.'}</Empty> : <Grid items={items.data.items} store={store} alone={alone} onAdd={onAdd} />}
      </div>
    </section>
  );
}
const Grid = ({ items, store, alone, onAdd }: { items: Sellable[]; store: Store; alone: boolean; onAdd: (v: Sellable) => void }) => <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">{items.map((v) => {
  const left = Number(v.available), out = !alone && v.trackStock && left <= 0;
  return <li key={v.variantId}><button type="button" disabled={out || v.price === null} onClick={() => onAdd(v)} className="card flex h-28 w-full flex-col p-3.5 text-left transition-[border-color,transform] hover:border-brand active:scale-[0.98] disabled:bg-sunken disabled:shadow-none disabled:hover:border-line"><span className="line-clamp-2 leading-tight font-semibold">{v.title}</span>{v.name && <span className="truncate text-xs text-soft">{v.name}</span>}<span className="mt-auto flex w-full items-baseline justify-between gap-2"><span className="num text-base font-semibold">{v.price === null ? 'No price' : money(v.price, store.country.currency)}</span>{v.trackStock && <span className={cx('num text-xs', out ? 'font-semibold text-bad-text' : left <= 5 ? 'font-semibold text-warn-text' : 'text-soft')}>{out ? 'Out of stock' : `${count(left)} left`}</span>}</span></button></li>;
})}</ul>;
