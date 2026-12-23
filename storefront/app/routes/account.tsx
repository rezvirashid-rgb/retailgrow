import { useState, type FormEvent } from 'react';
import { Link, useLoaderData, useRevalidator, type LoaderFunctionArgs, type MetaArgs } from 'react-router';
import { Grid } from '../components/ui';
import { api } from '../lib/api';
import { ask, ShopError } from '../lib/api.server';
import { day, money } from '../lib/format';
import { useInfo } from '../lib/shop';
import type { Card } from '../lib/types';

interface Me { name: string; email: string | null; phone: string | null; consents: Record<string, boolean>; orders: { token: string; number: string; status: string; total: number; createdAt: string; items: number }[]; wishlist: number[]; points: { balance: number; worth: number; tier: string | null } | null; saved: Card[] }
export async function loader({ request }: LoaderFunctionArgs) {
  try { const me = await ask<any>(request, '/me'); return { me: { ...me, saved: me.wishlist.length ? await ask<Card[]>(request, `/cards?ids=${me.wishlist.slice(0, 60).join(',')}`) : [] } as Me }; }
  catch (e) { if (e instanceof ShopError && e.status === 401) return { me: null }; throw e; }
}
export const shouldRevalidate = () => true;
export const meta = ({ matches }: MetaArgs) => [{ title: `Your account | ${(matches[0]?.loaderData as any)?.info.name ?? ''}` }, { name: 'robots', content: 'noindex' }];
const STATUS: Record<string, string> = { CONFIRMED: 'Received', PACKED: 'Packed', SHIPPED: 'On its way', COMPLETED: 'Complete', CANCELLED: 'Cancelled' };
export default function Account() { const { me } = useLoaderData<typeof loader>(); return me ? <Mine me={me} /> : <SignIn />; }

function SignIn() {
  const re = useRevalidator(), [contact, setContact] = useState(''), [code, setCode] = useState(''), [name, setName] = useState(''), [sent, setSent] = useState<string | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { if (!sent) setSent((await api<{ sent: string }>('/session/code', 'POST', { contact })).sent); else { await api('/session', 'POST', { contact, code, name: name || null }); await re.revalidate(); } } catch (x) { setError((x as Error).message); } setBusy(false); };
  return <div className="wrap max-w-md pt-10"><h1 className="text-3xl font-bold">Sign in</h1><p className="mt-1 text-soft">No password. We send a code to your phone or email.</p>
    <form onSubmit={submit} className="mt-6 space-y-4">
      <label className="block"><span className="label">Phone or email</span><input className="field" required value={contact} readOnly={!!sent} onChange={(e) => setContact(e.target.value)} autoComplete="username" /></label>
      {sent && <><p className="note" role="status">We sent a 6-digit code to your {sent}. It works for 10 minutes.</p><label className="block"><span className="label">Code</span><input className="field tracking-[0.4em]" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></label><label className="block"><span className="label">Your name, if you are new here</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} /></label></>}
      {error && <p className="alarm" role="alert">{error}</p>}
      <button className="btn-brand w-full" disabled={busy}>{sent ? 'Sign in' : 'Send code'}</button>
      {sent && <button type="button" className="w-full text-sm underline" onClick={() => { setSent(null); setCode(''); setError(''); }}>Use a different phone or email</button>}
    </form>
  </div>;
}
function Mine({ me }: { me: Me }) {
  const { info } = useInfo(), re = useRevalidator(), [name, setName] = useState(me.name), [saved, setSaved] = useState(''), m = (n: number) => money(info.currency, n);
  const save = async (body: unknown) => { try { await api('/me', 'PATCH', body); setSaved('Saved'); await re.revalidate(); } catch (e) { setSaved((e as Error).message); } };
  const out = async () => { await api('/session', 'DELETE').catch(() => {}); await re.revalidate(); };
  return <div className="wrap pt-8">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl font-bold">Hello, {me.name}</h1><button className="btn-line" onClick={out}>Sign out</button></div>
    {me.points && <p className="note mt-4">You have <strong>{me.points.balance} points</strong>, worth {m(me.points.worth)}{me.points.tier && `. ${me.points.tier} member`}. They work online and in our stores.</p>}
    <section className="mt-8"><h2 className="mb-3 text-xl font-bold">Your orders</h2>
      {me.orders.length ? <ul className="divide-y divide-line border-y border-line">{me.orders.map((o) => <li key={o.token}><Link to={`/order/${o.token}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-mist"><span><span className="font-semibold">{o.number}</span><span className="block text-sm text-soft">{day(o.createdAt)}, {o.items} {o.items === 1 ? 'item' : 'items'}</span></span><span className="text-right"><span className="block tabular-nums">{m(o.total)}</span><span className="text-sm text-soft">{STATUS[o.status] ?? o.status}</span></span></Link></li>)}</ul> : <p className="text-soft">No orders yet. <Link to="/shop" className="underline">Have a look around</Link>.</p>}
    </section>
    {me.saved.length > 0 && <section className="mt-10"><h2 className="mb-4 text-xl font-bold">Saved for later</h2><Grid items={me.saved} /></section>}
    <section className="mt-10 max-w-md space-y-3"><h2 className="text-xl font-bold">Your details</h2>
      <form onSubmit={(e) => { e.preventDefault(); void save({ name }); }} className="flex items-end gap-2"><label className="min-w-0 flex-1"><span className="label">Name</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} /></label><button className="btn-line">Save</button></form>
      <p className="text-soft">{[me.phone, me.email].filter(Boolean).join(', ')}</p>
      {(['EMAIL', 'SMS'] as const).map((c) => <label key={c} className="flex gap-3"><input type="checkbox" className="size-5 accent-(--brand)" checked={!!me.consents[c]} onChange={(e) => save({ consents: [{ channel: c, granted: e.target.checked }] })} />Offers by {c === 'SMS' ? 'text message' : 'email'}</label>)}
      {saved && <p role="status" className="text-sm text-soft">{saved}</p>}
    </section>
  </div>;
}
