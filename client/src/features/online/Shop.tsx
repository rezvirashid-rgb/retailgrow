import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, Store, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useSession } from '@/app/session';
import { Dialog, toast } from '@/components/overlay';
import { Load } from '@/components/record';
import { Alert, Badge, Button, Card, Empty, errorText, Form, IconButton, Input, PageHeader, Picker, Select, TextArea } from '@/components/ui';
import { api } from '@/services/api';
import { Check, useShops, type Company, type Overview } from './api';

interface Zone { name: string; areas: string[]; price: string; freeAbove: string | null; daysMin: number; daysMax: number; cashOnDelivery: boolean; jurisdictions: string[] | null }
interface Settings { delivery: boolean; pickup: boolean; cod: boolean; payAtStore: boolean; codLimit: number | null; maxUnpaid: number; gateways: number[]; manual: { code: string; instructions: string }[]; announcement: string; contact: Record<'phone' | 'email' | 'whatsapp' | 'facebook' | 'instagram', string>; policies: Record<'about' | 'delivery' | 'returns' | 'privacy' | 'terms', string>; reviews: boolean; reminders: boolean }
interface Detail {
  id: number; name: string; tagline: string | null; slug: string; status: 'OPEN' | 'CLOSED'; storeId: number; rowVer: string; settings: Settings; theme: { primary: string; accent: string }; logoUrl: string | null; companyName: string; countryCode: string; currency: { code: string };
  tenders: { code: string; label: string }[]; stores: { id: number; name: string }[]; gateways: { id: number; name: string }[]; pickupStores: number[] | null; zones: Zone[]; domains: { id: number; host: string; verifiedAt: string | null; record: { type: string; name: string; value: string } }[];
  url: string; address: { before: string; after: string }; previewUrl: string; checklist: { key: string; label: string; ok: boolean }[];
}
type Save = (patch: Record<string, unknown>, done?: string) => Promise<void>;

export function OnlineShop() {
  const q = useShops(), [params, setParams] = useSearchParams(), [start, setStart] = useState(false);
  return <Load query={q}>{(all) => {
    const shop = all.shops.find((s) => String(s.id) === params.get('shop')) ?? all.shops[0], free = all.companies.filter((c) => !c.shopId);
    return <><PageHeader title="Online shop" actions={<>{all.shops.length > 1 && <Picker label="Online shop" value={shop.id} onChange={(e) => setParams({ shop: e.target.value })}>{all.shops.map((s) => <option key={s.id} value={s.id}>{s.entityName}</option>)}</Picker>}{shop && free.length > 0 && <Button icon={Plus} onClick={() => setStart(true)}>Shop for another company</Button>}</>}>Sells the same products, stock and customers as your stores.</PageHeader>
      {shop ? <One key={shop.id} id={shop.id} /> : <div className="card"><Empty icon={Store} title="Sell online too" action={<Button variant="primary" icon={Plus} onClick={() => setStart(true)}>Start your online shop</Button>}>Choose an address and the store that sends out orders. Nothing is public until you open the shop.</Empty></div>}
      {start && <Start companies={free} all={all} onClose={() => setStart(false)} onDone={(id) => { setStart(false); void q.refetch(); setParams({ shop: String(id) }); }} />}</>;
  }}</Load>;
}
function Start({ companies, onClose, onDone }: { companies: Company[]; all: Overview; onClose: () => void; onDone: (id: number) => void }) {
  const { me } = useSession(), [company, setCompany] = useState(companies[0].id), stores = me.stores.filter((s) => s.legalEntityId === company);
  return <Dialog open title="Start your online shop" onClose={onClose}><Form onSubmit={async (v) => onDone((await api.post<{ id: number }>('/online/shops', { legalEntityId: company, storeId: Number(v.storeId), slug: v.slug, name: v.name })).id)}>{(busy) => <>
    {companies.length > 1 && <Select label="Company" value={company} onChange={(e) => setCompany(Number(e.target.value))}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
    <Input label="Shop name" name="name" required maxLength={80} defaultValue={companies.find((c) => c.id === company)?.name} />
    <Input label="Web address name" name="slug" required maxLength={40} hint="3 to 40 small letters, digits and dashes, for example nokshi" autoCapitalize="none" />
    <Select label="Store that sends out orders" name="storeId">{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
    <Button variant="primary" type="submit" busy={busy}>Start shop</Button></>}</Form></Dialog>;
}
function One({ id }: { id: number }) {
  const client = useQueryClient(), q = useQuery({ queryKey: ['online', 'shop', id], queryFn: () => api.get<Detail>(`/online/shops/${id}`) }), [busy, setBusy] = useState(false);
  const fresh = () => client.invalidateQueries({ queryKey: ['online'] });
  return <Load query={q}>{(s) => {
    const save: Save = async (patch, done = 'Saved') => { await api.patch(`/online/shops/${id}`, { ...patch, rowVer: s.rowVer }); await fresh(); toast(done); };
    const flip = async () => { setBusy(true); try { await save({ status: s.status === 'OPEN' ? 'CLOSED' : 'OPEN' }, s.status === 'OPEN' ? 'Shop closed' : 'Shop open'); } catch (e) { toast(errorText(e), true); } setBusy(false); };
    const missing = s.checklist.filter((c) => !c.ok);
    return <div className="space-y-4">
      <Card><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="flex items-center gap-2 text-base font-semibold">{s.name}<Badge tone={s.status === 'OPEN' ? 'good' : 'warn'} dot>{s.status === 'OPEN' ? 'Open' : 'Closed'}</Badge></p><a className="text-brand-text underline underline-offset-4" href={s.url} target="_blank" rel="noreferrer">{s.url}</a></div>
        <div className="flex flex-wrap gap-2"><a className="inline-flex h-10 items-center gap-2 rounded-md border border-line-strong px-4 font-semibold" href={s.previewUrl} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden />Preview</a><Button variant={s.status === 'OPEN' ? 'secondary' : 'primary'} busy={busy} disabled={s.status !== 'OPEN' && missing.length > 0} onClick={() => void flip()}>{s.status === 'OPEN' ? 'Close shop' : 'Open shop'}</Button></div></div>
        {missing.length > 0 && <div className="mt-4"><Alert tone="warn" title="Before the shop can open"><ul className="list-disc pl-5">{missing.map((m) => <li key={m.key}>{m.label}</li>)}</ul></Alert></div>}</Card>
      <div className="grid items-start gap-4 xl:grid-cols-2"><Basics s={s} save={save} /><Selling s={s} save={save} /></div>
      <Areas s={s} done={fresh} />
      <div className="grid items-start gap-4 xl:grid-cols-2"><Look s={s} save={save} /><Words s={s} save={save} /></div>
      <Domains s={s} done={fresh} />
    </div>;
  }}</Load>;
}
function Basics({ s, save }: { s: Detail; save: Save }) {
  return <Card title="Name and address"><Form key={s.rowVer} onSubmit={(v) => save({ name: v.name, tagline: v.tagline || null, slug: v.slug, storeId: Number(v.storeId) })}>{(busy) => <>
    <Input label="Shop name" name="name" defaultValue={s.name} required maxLength={80} />
    <Input label="Line under the name" name="tagline" optional defaultValue={s.tagline ?? ''} maxLength={160} />
    <Input label="Web address name" name="slug" defaultValue={s.slug} required hint={`${s.address.before}name${s.address.after}`} />
    <Select label="Store that sends out orders" name="storeId" defaultValue={s.storeId}>{s.stores.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
    <Button type="submit" busy={busy}>Save</Button></>}</Form></Card>;
}
function Selling({ s, save }: { s: Detail; save: Save }) {
  const [c, set] = useState(s.settings), [places, setPlaces] = useState(s.pickupStores ?? []), [text, setText] = useState(Object.fromEntries(s.settings.manual.map((m) => [m.code, m.instructions])));
  const on = <K extends keyof Settings>(k: K, v: Settings[K]) => set({ ...c, [k]: v }), pick = <T,>(list: T[], x: T, yes: boolean) => (yes ? [...list, x] : list.filter((y) => y !== x));
  return <Card title="Delivery, pickup and payment"><Form onSubmit={() => save({ settings: { ...c, manual: Object.entries(text).filter(([, t]) => t.trim()).map(([code, instructions]) => ({ code, instructions })) }, pickupStores: places })}>{(busy) => <>
    <Check label="We deliver" checked={c.delivery} onChange={(e) => on('delivery', e.target.checked)} />
    <Check label="Customers may collect from a store" checked={c.pickup} onChange={(e) => on('pickup', e.target.checked)} />
    {c.pickup && <fieldset className="space-y-2 pl-7"><legend className="sr-only">Pickup stores</legend>{s.stores.map((x) => <Check key={x.id} label={x.name} checked={places.includes(x.id)} onChange={(e) => setPlaces(pick(places, x.id, e.target.checked))} />)}</fieldset>}
    <Check label="Cash on delivery" checked={c.cod} onChange={(e) => on('cod', e.target.checked)} />
    {c.cod && <Input label="Largest order paid on delivery" optional type="number" min="1" value={c.codLimit ?? ''} onChange={(e) => on('codLimit', e.target.value ? Number(e.target.value) : null)} hint={`In ${s.currency.code}. Empty means no limit.`} />}
    <Check label="Pay at the store when collecting" checked={c.payAtStore} onChange={(e) => on('payAtStore', e.target.checked)} />
    {s.gateways.map((g) => <Check key={g.id} label={`Take payment with ${g.name}`} checked={c.gateways.includes(g.id)} onChange={(e) => on('gateways', pick(c.gateways, g.id, e.target.checked))} />)}
    {s.gateways.length === 0 && <p className="text-xs text-faint">To take card or wallet payments automatically, add a payment company under Connections.</p>}
    <fieldset className="space-y-3"><legend className="font-semibold">Payments you check yourself</legend><p className="text-xs text-faint">The customer pays in their own app and gives the transaction ID. Staff confirm it on the order. Write how to pay, or leave empty to not offer it.</p>
      {s.tenders.map((t) => <TextArea key={t.code} label={t.label} optional rows={2} maxLength={500} value={text[t.code] ?? ''} onChange={(e) => setText({ ...text, [t.code]: e.target.value })} />)}</fieldset>
    <Check label="Show reviews from buyers" checked={c.reviews} onChange={(e) => on('reviews', e.target.checked)} />
    <Check label="Remind shoppers who leave a full bag" checked={c.reminders} onChange={(e) => on('reminders', e.target.checked)} />
    <Button type="submit" busy={busy}>Save</Button></>}</Form></Card>;
}
const blank: Zone = { name: '', areas: [], price: '', freeAbove: null, daysMin: 1, daysMax: 3, cashOnDelivery: true, jurisdictions: null };
function Areas({ s, done }: { s: Detail; done: () => Promise<void> }) {
  const words = (z: Zone) => ({ ...z, areaText: z.areas.join(', '), taxText: (z.jurisdictions ?? []).join(', ') });
  const [rows, set] = useState(() => s.zones.map((z) => words({ ...z, price: String(Number(z.price)), freeAbove: z.freeAbove == null ? null : String(Number(z.freeAbove)) }))), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const change = (n: number, k: string, v: unknown) => set(rows.map((r, i) => (i === n ? { ...r, [k]: v } : r))), split = (t: string) => t.split(',').map((x) => x.trim()).filter(Boolean);
  const save = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { await api.put(`/online/shops/${s.id}/zones`, { zones: rows.map(({ areaText, taxText, ...r }) => ({ name: r.name, areas: split(areaText), price: r.price || '0', freeAbove: r.freeAbove || null, daysMin: r.daysMin, daysMax: r.daysMax, cashOnDelivery: r.cashOnDelivery, jurisdictions: split(taxText).length ? split(taxText) : null })) }); await done(); toast('Delivery areas saved'); } catch (x) { setError(errorText(x)); } setBusy(false); };
  return <Card title="Delivery areas" note="Cities or the first digits of postal codes, separated by commas. Leave one area’s list empty for everywhere else."><form onSubmit={save} className="space-y-4">
    {rows.map((r, n) => <fieldset key={n} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-6"><legend className="sr-only">Area {n + 1}</legend>
      <Input className="sm:col-span-2" label="Area name" required value={r.name} onChange={(e) => change(n, 'name', e.target.value)} />
      <Input className="sm:col-span-4" label="Cities and postal codes" optional value={r.areaText} onChange={(e) => change(n, 'areaText', e.target.value)} />
      <Input label={`Price (${s.currency.code})`} required type="number" min="0" step="any" value={r.price} onChange={(e) => change(n, 'price', e.target.value)} />
      <Input label="Free above" optional type="number" min="0" step="any" value={r.freeAbove ?? ''} onChange={(e) => change(n, 'freeAbove', e.target.value)} />
      <Input label="Days, from" type="number" min="0" max="90" value={r.daysMin} onChange={(e) => change(n, 'daysMin', Number(e.target.value))} />
      <Input label="Days, to" type="number" min="0" max="90" value={r.daysMax} onChange={(e) => change(n, 'daysMax', Number(e.target.value))} />
      {s.countryCode === 'US' && <Input label="Tax codes" optional value={r.taxText} onChange={(e) => change(n, 'taxText', e.target.value)} hint="State and city, e.g. NY" />}
      <div className="flex items-end justify-between gap-2 sm:col-span-2"><Check label="Cash on delivery" checked={r.cashOnDelivery} onChange={(e) => change(n, 'cashOnDelivery', e.target.checked)} /><IconButton label={`Remove area ${r.name || n + 1}`} icon={Trash2} onClick={() => set(rows.filter((_, i) => i !== n))} /></div>
    </fieldset>)}
    {error && <Alert tone="bad">{error}</Alert>}
    <div className="flex gap-2"><Button icon={Plus} onClick={() => set([...rows, words(blank)])}>Add area</Button><Button type="submit" busy={busy}>Save areas</Button></div>
  </form></Card>;
}
function Look({ s, save }: { s: Detail; save: Save }) {
  const [theme, set] = useState(s.theme), [busy, setBusy] = useState(false);
  const logo = async (file: File | undefined) => { if (!file) return; setBusy(true); try { const f = new FormData(); f.set('file', file); const r = await api.post<{ id: number }>('/online/files', f); await save({ logoFileId: r.id }, 'Logo saved'); } catch (e) { toast(errorText(e), true); } setBusy(false); };
  return <Card title="Look" note="The 3D rooms use these colours too."><Form onSubmit={() => save({ theme })}>{(saving) => <>
    {([['primary', 'Main colour'], ['accent', 'Second colour']] as const).map(([k, label]) => <label key={k} className="flex items-center gap-3 font-semibold"><input type="color" className="h-10 w-16 rounded-md border border-line-strong bg-surface" value={theme[k]} onChange={(e) => set({ ...theme, [k]: e.target.value })} />{label}<span className="font-normal text-faint">{theme[k]}</span></label>)}
    <div><p className="mb-1.5 font-semibold">Logo</p><div className="flex flex-wrap items-center gap-3">{s.logoUrl && <img src={`/api/v1${s.logoUrl.replace(/\/\d+\.webp$/, '/320.webp')}`} alt="Current logo" className="h-12 rounded-md" />}<input type="file" accept="image/*" aria-label="Choose a logo" disabled={busy} onChange={(e) => void logo(e.target.files?.[0])} />{s.logoUrl && <Button variant="quiet" onClick={() => void save({ logoFileId: null }, 'Logo removed')}>Remove</Button>}</div></div>
    <Button type="submit" busy={saving}>Save colours</Button></>}</Form></Card>;
}
function Words({ s, save }: { s: Detail; save: Save }) {
  const c = s.settings;
  return <Card title="Words and contact"><Form key={s.rowVer} onSubmit={(v) => save({ settings: { ...c, announcement: v.announcement, contact: { phone: v.phone, email: v.email, whatsapp: v.whatsapp, facebook: v.facebook, instagram: v.instagram }, policies: { about: v.about, delivery: v.delivery, returns: v.returns, privacy: v.privacy, terms: v.terms } } })}>{(busy) => <>
    <Input label="Notice at the top of the shop" name="announcement" optional defaultValue={c.announcement} maxLength={200} />
    <div className="grid gap-3 sm:grid-cols-2">{(['phone', 'email', 'whatsapp', 'facebook', 'instagram'] as const).map((k) => <Input key={k} label={{ phone: 'Phone', email: 'Email', whatsapp: 'WhatsApp', facebook: 'Facebook', instagram: 'Instagram' }[k]} name={k} optional defaultValue={c.contact[k]} />)}</div>
    {(['about', 'delivery', 'returns', 'privacy', 'terms'] as const).map((k) => <TextArea key={k} label={{ about: 'About us', delivery: 'Delivery', returns: 'Returns', privacy: 'Privacy', terms: 'Terms' }[k]} name={k} optional rows={3} defaultValue={c.policies[k]} />)}
    <Button type="submit" busy={busy}>Save</Button></>}</Form></Card>;
}
function Domains({ s, done }: { s: Detail; done: () => Promise<void> }) {
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); await done(); toast(ok); } catch (e) { toast(errorText(e), true); } };
  return <Card title="Your own web address" note="Point the domain at your shop’s server, then prove it is yours."><div className="space-y-4">
    {s.domains.map((d) => <div key={d.id} className="rounded-lg border border-line p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{d.host} <Badge tone={d.verifiedAt ? 'good' : 'warn'} dot>{d.verifiedAt ? 'Verified' : 'Waiting'}</Badge></p><div className="flex gap-2">{!d.verifiedAt && <Button size="sm" onClick={() => void run(() => api.post(`/online/domains/${d.id}/verify`), 'Domain verified')}>Check now</Button>}<IconButton label={`Remove ${d.host}`} icon={Trash2} onClick={() => void run(() => api.del(`/online/domains/${d.id}`), 'Domain removed')} /></div></div>
      {!d.verifiedAt && <p className="mt-2 text-xs break-all text-soft">Add a {d.record.type} record named <code>{d.record.name}</code> with the value <code>{d.record.value}</code></p>}</div>)}
    <Form onSubmit={async (v) => { await api.post(`/online/shops/${s.id}/domains`, { host: v.host }); await done(); toast('Domain added'); }}>{(busy) => <div className="flex flex-wrap items-end gap-2"><Input label="Domain" name="host" className="min-w-64" placeholder="shop.example.com" autoCapitalize="none" /><Button type="submit" busy={busy}>Add domain</Button></div>}</Form>
  </div></Card>;
}
