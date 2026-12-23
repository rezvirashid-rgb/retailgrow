import { useQuery } from '@tanstack/react-query';
import { ImagePlus, Trash2, Upload, X } from 'lucide-react';
import { useDeferredValue, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/services/api';
import { cx } from '@/utils/cx';
import { count } from '@/utils/format';
import { Dialog, toast } from './overlay';
import { Alert, Button, errorText, Form, IconButton, SearchBox, TextArea } from './ui';

export interface Item { id: number; productId: number; sku: string; barcode: string | null; name: string | null; title: string; unit: string; trackStock: boolean; categoryName: string; price: string | null; nextPrice: string | null; nextFrom: string | null; avgCost?: string | null }
export const itemName = (i: { title: string; name?: string | null; variantName?: string | null }) => [i.title, i.name ?? i.variantName].filter(Boolean).join(', ');
/** Finds something by typing, and lists the matches under the box. A scanner's Enter picks an only match. */
export function Finder<T>({ label, load, show, onPick, autoFocus, name, className }: { label: string; name: string; load: (term: string) => Promise<T[]>; show: (row: T) => ReactNode; onPick: (row: T) => void; autoFocus?: boolean; className?: string }) {
  const [q, setQ] = useState(''), term = useDeferredValue(q.trim()), [at, setAt] = useState(0), found = useQuery({ queryKey: ['find', name, term], queryFn: () => load(term), enabled: term.length >= 2 }), rows = term.length >= 2 ? found.data ?? [] : [], open = term.length >= 2, want = useRef(false);
  const pick = (r: T) => { setQ(''); setAt(0); want.current = false; onPick(r); };
  if (want.current && found.isSuccess && term === q.trim() && !found.isFetching) { want.current = false; if (rows.length === 1) queueMicrotask(() => pick(rows[0])); }
  return (
    <div className={cx('relative', className)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setQ(''); }}>
      <SearchBox label={label} role="combobox" aria-expanded={open} aria-controls={`find-${name}`} aria-autocomplete="list" autoComplete="off" autoFocus={autoFocus} value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, Math.min(rows.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1)))); }
        if (e.key === 'Enter') { e.preventDefault(); if (rows[at] && term === q.trim() && !found.isFetching) pick(rows[at]); else want.current = true; } if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} />
      {open && <ul id={`find-${name}`} role="listbox" aria-label={label} className="absolute z-30 mt-1.5 max-h-72 w-full overflow-y-auto rounded-xl border border-line bg-raised p-1.5 shadow-pop">
        {rows.map((r, i) => <li key={i} role="option" aria-selected={i === at} tabIndex={-1} onMouseEnter={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)} className={cx('flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2', i === at && 'bg-hover')}>{show(r)}</li>)}
        {!rows.length && <li role="option" aria-selected={false} aria-disabled className="px-2.5 py-2 text-soft">{found.error ? errorText(found.error) : found.isFetching ? 'Searching…' : 'Nothing found'}</li>}
      </ul>}
    </div>
  );
}
export const ItemFinder = ({ onPick, priceListId, entityId, autoFocus, className }: { onPick: (i: Item) => void; priceListId?: number; entityId?: number; autoFocus?: boolean; className?: string }) => <Finder<Item> name="items" label="Scan or search an item" className={className} autoFocus={autoFocus} load={async (search) => (await api.list<Item>('/variants', { search, priceListId, entityId, limit: 12 })).data} onPick={onPick} show={(i) => <><span className="min-w-0"><span className="block truncate font-semibold">{itemName(i)}</span><span className="num text-xs text-soft">{i.sku}{i.barcode && `, ${i.barcode}`}</span></span><span className="shrink-0 text-xs text-soft">{i.categoryName}</span></>} />;
export interface CustomerHit { id: number; name: string; phone: string | null; code: string }
export const CustomerFinder = ({ onPick, autoFocus }: { onPick: (c: CustomerHit) => void; autoFocus?: boolean }) => <Finder<CustomerHit> name="customers" label="Phone, name or code" autoFocus={autoFocus} load={(q) => api.get('/customers/lookup', { q })} onPick={onPick} show={(c) => <><span className="font-semibold">{c.name}</span><span className="num text-soft">{c.phone ?? c.code}</span></>} />;
/** A picked record shown as a removable chip, or the box to find one. */
export const Picked = ({ label, value, onClear, children }: { label: string; value: string | null; onClear: () => void; children: ReactNode }) => <div><p className="mb-1.5 font-semibold">{label}</p>{value ? <div className="flex h-10 items-center justify-between rounded-md bg-brand-soft pr-1 pl-3 font-semibold text-brand-text">{value}<IconButton size="sm" label={`Remove ${value}`} icon={X} onClick={onClear} /></div> : children}</div>;

/** What went wrong with a form that has item lines, naming the item. */
export const problem = (e: unknown, lines: ItemLine[] = []) => (e instanceof ApiError && e.fields.length ? [...new Set(e.fields.map((f) => { const n = /^lines\.(\d+)/.exec(f.field)?.[1], l = n && lines[Number(n)]; return l ? `${l.title}: ${f.message.charAt(0).toLowerCase()}${f.message.slice(1)}` : f.message; }))].join('. ') : errorText(e));
export type ItemLine = { variantId: number; title: string; sku: string; unit: string } & Record<string, string | number | null | undefined>;
export interface LineField { key: string; label: string; /** Filled in when the item is added. */ start?: (i: Item) => string; wide?: boolean }
export const newLine = (i: Item, fields: LineField[]): ItemLine => ({ variantId: i.id, title: itemName(i), sku: i.sku, unit: i.unit, ...Object.fromEntries(fields.map((f) => [f.key, f.start?.(i) ?? ''])) });
/** Rows of items with numbers beside them. Scanning an item already in the list adds one to its quantity. */
export function ItemLines({ lines, onChange, fields, total, empty = 'Scan or search to add the first item.', fixed, entityId }: { /** Whose average cost to fill in. */ entityId?: number; lines: ItemLine[]; onChange: (l: ItemLine[]) => void; fields: LineField[]; total?: (l: ItemLine) => ReactNode; empty?: string; /** The items are given, only the numbers change. */ fixed?: boolean }) {
  const set = (id: number, p: Partial<ItemLine>) => onChange(lines.map((l) => (l.variantId === id ? { ...l, ...p } as ItemLine : l)));
  return <div>
    {!fixed && <ItemFinder entityId={entityId} onPick={(i) => { const old = lines.find((l) => l.variantId === i.id), q = fields[0].key; if (old) set(i.id, { [q]: String(Number(old[q] || 0) + 1) }); else onChange([...lines, newLine(i, fields)]); }} />}
    {lines.length ? <div className="mt-3 overflow-x-auto"><table className="w-full"><thead><tr className="border-b border-line text-left text-xs text-soft"><th className="py-2 pr-3 font-semibold">Item</th>{fields.map((f) => <th key={f.key} className="px-1.5 py-2 text-right font-semibold whitespace-nowrap">{f.label}</th>)}{total && <th className="py-2 pl-3 text-right font-semibold">Total</th>}{!fixed && <th className="w-10"><span className="sr-only">Remove</span></th>}</tr></thead>
      <tbody className="divide-y divide-line">{lines.map((l) => <tr key={l.variantId}><td className="py-2 pr-3"><span className="font-semibold">{l.title}</span><span className="num block text-xs text-soft">{l.sku}</span></td>{fields.map((f) => <td key={f.key} className="w-px px-1.5 py-2"><input aria-label={`${f.label}, ${l.title}`} inputMode={f.wide ? undefined : 'decimal'} value={String(l[f.key] ?? '')} onChange={(e) => set(l.variantId, { [f.key]: e.target.value })} className={cx('field', f.wide ? 'w-40' : 'num w-24 text-right')} /></td>)}{total && <td className="num py-2 pl-3 text-right font-semibold whitespace-nowrap">{total(l)}</td>}{!fixed && <td className="pl-1"><IconButton size="sm" label={`Remove ${l.title}`} icon={Trash2} onClick={() => onChange(lines.filter((x) => x !== l))} /></td>}</tr>)}</tbody></table></div>
      : <p className="mt-3 rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-soft">{empty}</p>}
  </div>;
}

/** Uploads an image or PDF and hands back its id. */
export function ImageField({ url, onChange }: { url: string | null; onChange: (fileId: number | null, url: string | null) => void }) {
  const [busy, setBusy] = useState(false), input = useRef<HTMLInputElement>(null);
  async function send(f: File | undefined) { if (!f) return; setBusy(true); try { const r = await upload(f); onChange(r.id, r.url); } catch (e) { toast(errorText(e), true); } finally { setBusy(false); } }
  return <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void send(e.dataTransfer.files[0]); }} className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-xl border border-dashed border-line-strong bg-sunken">
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Product photo" onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ''; }} />
    {url ? <><img src={url} alt="" className="size-full object-cover" /><div className="absolute inset-x-2 bottom-2 flex gap-2"><Button size="sm" className="flex-1" busy={busy} onClick={() => input.current?.click()}>Change</Button><IconButton size="sm" variant="secondary" label="Remove photo" icon={Trash2} onClick={() => onChange(null, null)} /></div></> : <div className="p-4 text-center"><Button icon={ImagePlus} busy={busy} onClick={() => input.current?.click()}>Add a photo</Button><p className="mt-2 text-xs text-soft">PNG, JPEG or WebP, up to 5 MB</p></div>}
  </div>;
}
export const upload = (f: File) => { const d = new FormData(); d.append('file', f); return api.post<{ id: number; url: string; name: string }>('/files', d); };

interface Checked { valid: boolean; errors: { row: number; message: string }[]; imported: number }
/** Checks a CSV first and shows every problem by row; nothing is saved until the whole file is clean. */
export function ImportDialog({ title, columns, example, send, describe, onDone, onClose, children, ready = true }: { title: string; columns: string; example: string; send: (csv: string, dryRun: boolean) => Promise<Checked>; describe: (r: any) => string; onDone: (r: any) => void; onClose: () => void; children?: ReactNode; ready?: boolean }) {
  const [csv, setCsv] = useState<{ name: string; text: string } | null>(null), [checked, setChecked] = useState<Checked | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), input = useRef<HTMLInputElement>(null);
  async function run(dry: boolean, text = csv?.text) { if (!text) return; setBusy(true); setError(null); try { const r = await send(text, dry); if (dry || !r.valid) setChecked(r); else { toast(`${describe(r)} imported`); onDone(r); } } catch (e) { setError(e instanceof ApiError && e.fields.length ? e.fields.map((f) => f.message).join('. ') : errorText(e)); setChecked(null); } finally { setBusy(false); } }
  const template = () => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([`${columns}\n${example}\n`], { type: 'text/csv' })), download: 'template.csv' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  return (
    <Dialog open title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!checked?.valid} onClick={() => void run(false)}>Import</Button></>}>
      <div className="space-y-4">{children}
        <p className="text-soft">Columns: <span className="num text-text">{columns.replaceAll(',', ', ')}</span>. <button type="button" onClick={template} className="font-semibold text-brand-text hover:underline">Download a template</button></p>
        <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-label="CSV file" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const text = await f.text(); setCsv({ name: f.name, text }); setChecked(null); await run(true, text); }} />
        <Button icon={Upload} busy={busy && !checked} disabled={!ready} onClick={() => input.current?.click()} className="w-full">{csv ? `${csv.name}. Choose another file` : 'Choose a CSV file'}</Button>
        {error && <Alert tone="bad">{error}</Alert>}
        {checked && (checked.valid ? <Alert tone="good" title="The file is ready">{describe(checked)} will be added.</Alert> : <Alert tone="bad" title={`${count(checked.errors.length)} ${checked.errors.length === 1 ? 'row needs' : 'rows need'} fixing. Nothing was imported.`}><ul className="mt-1 max-h-56 overflow-y-auto">{checked.errors.map((x, i) => <li key={i} className="num">Row {x.row}: {x.message}</li>)}</ul></Alert>)}
      </div>
    </Dialog>
  );
}
/** One question before something that is hard to undo, with an optional note. */
export function Ask({ title, text, button, danger, note, onYes, onClose, children }: { title: string; text?: ReactNode; button: string; danger?: boolean; note?: 'optional' | 'required'; onYes: (note: string, values: Record<string, string>) => Promise<unknown>; onClose: () => void; children?: ReactNode }) {
  return <Dialog open size="sm" title={title} onClose={onClose}><Form onSubmit={async (v) => { if (note === 'required' && !v.note?.trim()) throw new Error('Add a short note'); await onYes(v.note?.trim() ?? '', v); onClose(); }}>{(busy) => <>{text && <p>{text}</p>}{children}{note && <TextArea label="Note" name="note" optional={note === 'optional'} maxLength={300} autoFocus />}<div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>{button}</Button></div></>}</Form></Dialog>;
}
