import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PauseCircle, Trash2, UserPlus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useSession, type Store } from '@/app/session';
import { Dialog, toast } from '@/components/overlay';
import { Alert, Button, Empty, errorText, Failed, Form, IconButton, Input, SearchBox, Segments, Skeleton, TextArea } from '@/components/ui';
import { api, ApiError } from '@/services/api';
import { ago, count, money } from '@/utils/format';
import { ApprovalFields, noApprover } from './Approval';
import { cartRequest, emptyCart, type Buyer, type Cart, type CartCustomer, type Line } from './cart';

interface Found extends CartCustomer { code: string; email: string | null; taxExempt: boolean; exemptUntil: string | null; status: string }
const phoneLike = (s: string) => /^[+\d][\d\s-]{4,}$/.test(s);
/** Find a customer by phone, name or code, or add one without leaving the sale. */
export function CustomerDialog({ onPick, onClose }: { onPick: (c: CartCustomer) => void; onClose: () => void }) {
  const { can } = useSession(), [q, setQ] = useState(''), term = useDeferredValue(q.trim()), [adding, setAdding] = useState(false), [twin, setTwin] = useState<string | null>(null);
  const found = useQuery({ queryKey: ['customer-lookup', term], queryFn: () => api.get<Found[]>('/customers/lookup', { q: term }), enabled: term.length >= 2 && !adding });
  if (adding) return (
    <Dialog open size="sm" title="New customer" onClose={onClose}>
      <Form onSubmit={async (v) => {
        try { const r = await api.post<{ id: number }>('/customers', { name: v.name, phone: v.phone || null, email: v.email || null, source: 'POS', confirmDuplicate: !!twin }); onPick({ id: r.id, name: v.name, phone: v.phone || null }); }
        catch (e) { if (e instanceof ApiError && e.code === 'DUPLICATE_CUSTOMER') { setTwin(e.message); return; } throw e; }
      }}>{(busy) => <>
        <Input label="Name" name="name" required maxLength={160} autoFocus defaultValue={phoneLike(term) ? '' : term} /><Input label="Phone" name="phone" inputMode="tel" optional defaultValue={phoneLike(term) ? term : ''} /><Input label="Email" name="email" type="email" optional />
        {twin && <Alert tone="warn" title="This may be someone you already have">{twin} Save again to add them anyway.</Alert>}
        <div className="flex justify-end gap-2"><Button onClick={() => { setAdding(false); setTwin(null); }}>Back</Button><Button type="submit" variant="primary" busy={busy}>{twin ? 'Add anyway' : 'Add customer'}</Button></div></>}</Form>
    </Dialog>
  );
  return (
    <Dialog open size="sm" title="Customer" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (found.data?.length === 1) onPick(found.data[0]); }}><SearchBox label="Phone, name or code" autoFocus value={q} onChange={(e) => setQ(e.target.value)} /></form>
      <div className="mt-3 min-h-48">
        {found.error ? <Failed className="py-6" error={found.error} onRetry={() => void found.refetch()} /> : term.length < 2 ? <p className="py-6 text-center text-soft">Type at least two characters.</p> : !found.data ? <Skeleton className="h-24" /> : !found.data.length ? <Empty className="py-6" title="No customer found" /> : (
          <ul className="-mx-2">{found.data.map((c) => <li key={c.id}><button type="button" onClick={() => onPick({ id: c.id, name: c.name, phone: c.phone, taxExempt: c.taxExempt && (!c.exemptUntil || c.exemptUntil.slice(0, 10) >= new Date().toISOString().slice(0, 10)) })} className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2.5 text-left hover:bg-hover"><span className="min-w-0"><span className="block truncate font-semibold">{c.name}</span><span className="num block text-xs text-soft">{c.phone ?? c.email ?? c.code}</span></span>{c.taxExempt && <span className="text-xs text-faint">Tax exempt</span>}</button></li>)}</ul>)}
      </div>
      {can('customers.write') && <Button icon={UserPlus} className="mt-2 w-full" onClick={() => setAdding(true)}>Add a new customer</Button>}
    </Dialog>
  );
}
const KINDS = [{ value: 'PERCENT', label: 'Percent' }, { value: 'FIXED', label: 'Amount' }] as const;
type Kind = (typeof KINDS)[number]['value'];
export function LineDialog({ line, store, onSave, onRemove, onClose }: { line: Line; store: Store; onSave: (p: Partial<Line>) => void; onRemove: () => void; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>(line.discount?.type ?? 'PERCENT'), fmt = store.country.currency, bad = (v: string) => !/^\d{1,11}(\.\d{1,4})?$/.test(v.trim());
  return (
    <Dialog open size="sm" title={line.title} onClose={onClose}>
      <Form onSubmit={async (v) => {
        if (bad(v.quantity) || Number(v.quantity) <= 0) throw new Error('Enter a quantity above zero'); if (bad(v.price)) throw new Error('Enter a valid price'); if (v.discount && bad(v.discount)) throw new Error('Enter a valid discount'); if (kind === 'PERCENT' && Number(v.discount) > 100) throw new Error('A percentage cannot exceed 100');
        onSave({ quantity: v.quantity.trim(), unitPrice: Number(v.price) === Number(line.price) ? null : v.price.trim(), discount: Number(v.discount) > 0 ? { type: kind, value: v.discount.trim() } : null });
      }}>
        <div className="grid grid-cols-2 gap-4"><Input label={`Quantity (${line.unit})`} name="quantity" inputMode="decimal" autoFocus defaultValue={line.quantity} onFocus={(e) => e.target.select()} /><Input label={`Unit price (${fmt.code})`} name="price" inputMode="decimal" defaultValue={Number(line.unitPrice ?? line.price).toFixed(fmt.decimals)} hint={line.unitPrice != null ? `Shelf price ${money(line.price, fmt)}` : undefined} /></div>
        <div className="flex items-end gap-3"><Input className="flex-1" label="Discount on this line" name="discount" optional inputMode="decimal" defaultValue={line.discount?.value} /><Segments label="Discount type" value={kind} onChange={setKind} options={[...KINDS]} /></div>
        <div className="flex justify-between gap-2 pt-1"><Button variant="quiet" icon={Trash2} onClick={onRemove}>Remove</Button><Button type="submit" variant="primary">Save</Button></div>
      </Form>
    </Dialog>
  );
}
/** Discount on the whole sale, and coupon codes. A code is checked with the server before it is kept. */
export function DiscountDialog({ cart, store, check, onSave, onClose }: { cart: Cart; store: Store; check: (c: Cart) => Promise<unknown>; onSave: (p: Partial<Cart>) => void; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>(cart.orderDiscount?.type ?? 'PERCENT');
  return (
    <Dialog open size="sm" title="Discount and coupons" onClose={onClose}>
      <Form onSubmit={async (v) => { const code = v.coupon.trim().toUpperCase(); if (!code) throw new Error('Enter a coupon code'); if (cart.coupons.includes(code)) throw new Error('That coupon is already on this sale'); const coupons = [...cart.coupons, code]; await check({ ...cart, coupons }); onSave({ coupons }); }}>{(busy) => <div className="flex items-end gap-2"><Input className="flex-1" label="Coupon code" name="coupon" autoFocus autoCapitalize="characters" autoComplete="off" /><Button type="submit" busy={busy}>Apply</Button></div>}</Form>
      <hr className="my-5 border-line" />
      <Form onSubmit={async (v) => { const n = v.discount.trim(); if (n && !/^\d{1,11}(\.\d{1,4})?$/.test(n)) throw new Error('Enter a valid discount'); const orderDiscount = Number(n) > 0 ? { type: kind, value: n } : null; await check({ ...cart, orderDiscount }); onSave({ orderDiscount }); }}>{(busy) => <><div className="flex items-end gap-3"><Input className="flex-1" label={kind === 'PERCENT' ? 'Discount on the whole sale (%)' : `Discount on the whole sale (${store.currencyCode})`} name="discount" inputMode="decimal" defaultValue={cart.orderDiscount?.value} /><Segments label="Discount type" value={kind} onChange={setKind} options={[...KINDS]} /></div><Button type="submit" variant="primary" busy={busy} className="w-full">Save discount</Button></>}</Form>
    </Dialog>
  );
}
export function BuyerDialog({ cart, store, required, onSave, onClose }: { cart: Cart; store: Store; required: boolean; onSave: (b: Buyer | null) => void; onClose: () => void }) {
  const b = cart.buyer;
  return (
    <Dialog open size="sm" title="Buyer details" onClose={onClose}>
      {required && <div className="mb-4"><Alert tone="warn">A sale this large needs the buyer’s name and address on the invoice.</Alert></div>}
      <Form onSubmit={async (v) => { if (required && (!v.name.trim() || !v.address.trim())) throw new Error('Enter the buyer’s name and address'); const x = Object.fromEntries(Object.entries(v).filter(([, s]) => s.trim())); onSave(Object.keys(x).length ? x : null); }}>
        <Input label="Name" name="name" autoFocus optional={!required} maxLength={160} defaultValue={b?.name ?? cart.customer?.name} /><TextArea label="Address" name="address" optional={!required} maxLength={400} defaultValue={b?.address} />
        <Input label={store.country.taxId.label} name="taxRegNo" optional maxLength={40} defaultValue={b?.taxRegNo} hint={`For example ${store.country.taxId.example}`} /><Button type="submit" variant="primary" className="w-full">Save</Button>
      </Form>
    </Dialog>
  );
}
interface Held { id: number; label: string; cart: Cart; userName: string; createdAt: string }
export function HeldDialog({ cart, storeId, onResume, onHeld, onClose }: { cart: Cart; storeId: number; onResume: (c: Cart) => void; onHeld: () => void; onClose: () => void }) {
  const client = useQueryClient(), list = useQuery({ queryKey: ['held', storeId], queryFn: () => api.get<Held[]>('/held-carts') }), [busy, setBusy] = useState<number | null>(null), full = cart.items.length > 0;
  // Taking it off hold is the claim: whoever removes it first gets the sale, so two tills cannot both resume it.
  const take = async (h: Held, keep: boolean) => { setBusy(h.id); try { await api.del(`/held-carts/${h.id}`); if (keep) onResume({ ...emptyCart(), ...h.cart, key: crypto.randomUUID() }); } catch (e) { toast(e instanceof ApiError && e.status === 404 ? 'Another till already took that sale' : errorText(e), true); } finally { setBusy(null); void client.invalidateQueries({ queryKey: ['held'] }); } };
  return (
    <Dialog open size="sm" title="Sales on hold" onClose={onClose}>
      {full && <Form className="mb-5" onSubmit={async (v) => { const { key: _, ...rest } = cart; await api.post('/held-carts', { label: v.label.trim() || 'Held sale', cart: rest }); await client.invalidateQueries({ queryKey: ['held'] }); toast('Sale put on hold'); onHeld(); }}>{(b) => <div className="flex items-end gap-2"><Input className="flex-1" label="Hold this sale as" name="label" autoFocus maxLength={80} defaultValue={cart.customer?.name} placeholder="Blue jacket, back in 5 minutes" /><Button type="submit" variant="primary" icon={PauseCircle} busy={b}>Hold</Button></div>}</Form>}
      {list.error ? <Failed className="py-6" error={list.error} onRetry={() => void list.refetch()} /> : !list.data ? <Skeleton className="h-24" /> : !list.data.length ? <Empty className="py-6" icon={PauseCircle} title="Nothing on hold" /> : <ul className="divide-y divide-line">{list.data.map((h) => <li key={h.id} className="flex items-center gap-2 py-2.5"><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{h.label}</span><span className="block text-xs text-soft">{count(h.cart.items.length)} {h.cart.items.length === 1 ? 'line' : 'lines'}, {h.userName}, {ago(h.createdAt)}</span></span><IconButton label={`Discard ${h.label}`} icon={Trash2} disabled={busy !== null} onClick={() => void take(h, false)} /><Button size="sm" disabled={full || busy !== null} busy={busy === h.id} onClick={() => void take(h, true)}>Resume</Button></li>)}</ul>}
      {full && !!list.data?.length && <p className="mt-3 text-xs text-faint">Finish or hold the current sale before resuming another.</p>}
    </Dialog>
  );
}

/** Reserves the cart's items for a named customer instead of selling them now. */
export function OrderDialog({ cart, store, reasons, onSaved, onClose }: { cart: Cart; store: Store; reasons: string[]; onSaved: (id: number, number: string) => void; onClose: () => void }) {
  const [how, setHow] = useState<'PICKUP' | 'DELIVERY'>('PICKUP'), [approver, setApprover] = useState(noApprover);
  return (
    <Dialog open size="sm" title="Save as order" onClose={onClose}>
      <Form onSubmit={async (v) => { const r = await api.post<{ id: number; number: string }>('/orders', { ...cartRequest(cart), fulfilment: how, address: how === 'DELIVERY' ? v.address : null, contactPhone: v.contactPhone || null, promisedAt: v.promisedAt || null, note: v.note || null, approval: reasons.length && approver.userId ? { userId: Number(approver.userId), pin: approver.pin } : undefined }, cart.key); onSaved(r.id, r.number); }}>{(busy) => <>
        <p className="text-soft">The items are held for {cart.customer?.name}. You can take a deposit on the order.</p>
        <Segments label="How it reaches the customer" value={how} onChange={setHow} options={[{ value: 'PICKUP', label: 'Pickup' }, { value: 'DELIVERY', label: 'Delivery' }]} />
        {how === 'DELIVERY' && <TextArea label="Delivery address" name="address" required maxLength={400} autoFocus />}<div className="grid grid-cols-2 gap-4"><Input label="Phone" name="contactPhone" optional defaultValue={cart.customer?.phone ?? ''} /><Input label="Promised for" name="promisedAt" type="date" optional /></div><TextArea label="Note" name="note" optional maxLength={500} />
        <ApprovalFields reasons={reasons} perm="pos.approve" storeId={store.id} value={approver} onChange={setApprover} /><Button type="submit" variant="primary" busy={busy} className="w-full">Save order</Button></>}</Form>
    </Dialog>
  );
}
