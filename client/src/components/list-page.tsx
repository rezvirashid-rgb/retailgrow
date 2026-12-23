import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Columns3, Download } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useSession } from '@/app/session';
import { api, type Meta } from '@/services/api';
import { DataTable, type Column } from './data-table';
import { toast } from './overlay';
import { Button, errorText, PageHeader, Picker, SearchBox } from './ui';

export type Filter = { name: string; label: string } & ({ options: [value: string, label: string][]; /** The choice shown when nothing is picked. */ all?: string; day?: undefined } | { day: true; options?: undefined });
export interface ListProps<T> {
  title: string; note?: ReactNode; path: string; columns: Column<T>[]; search?: string; filters?: Filter[]; /** Always sent, never shown. */ fixed?: Record<string, string | number | undefined>; /** Address-bar values that narrow the list without a control of their own, such as one customer. */ pass?: string[]; /** Limit to the store picked at the top of the page. */ byStore?: boolean;
  actions?: ReactNode; open?: (row: T) => string; onOpen?: (row: T) => void; empty?: ReactNode; summary?: (meta: Meta | null | undefined) => ReactNode; csv?: boolean; rowKey?: (row: T) => string | number; children?: ReactNode; bare?: boolean;
}
/** Search, filters, sorting and paging live in the address bar, so a list can be bookmarked and Back returns to it. */
export function ListPage<T extends object>(p: ListProps<T>) {
  const [hidden, setHidden] = useState<string[]>(() => stored(p.title)), columns = p.columns.filter((c, i) => !i || !hidden.includes(c.key)), toggle = (key: string) => { const next = hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key]; setHidden(next); localStorage.setItem(`rf.cols.${p.title}`, JSON.stringify(next)); };
  const { storeId } = useSession(), go = useNavigate(), [params, setParams] = useSearchParams(), [saving, setSaving] = useState(false), names = [...(p.filters ?? []).map((f) => f.name), ...(p.pass ?? [])], q = params.get('q') ?? '', [text, setText] = useState(q), typed = useRef(q);
  const set = (next: Record<string, string | null>) => setParams((old) => { const n = new URLSearchParams(old); if (!('page' in next)) n.delete('page'); for (const k in next) { if (next[k]) n.set(k, next[k]); else n.delete(k); } return n; }, { replace: true });
  useEffect(() => { if (q !== typed.current) { typed.current = q; setText(q); } }, [q]);
  useEffect(() => { if (text === typed.current) return; const t = setTimeout(() => { typed.current = text; set({ q: text.trim() }); }, 250); return () => clearTimeout(t); });
  const query = { ...p.fixed, ...Object.fromEntries(names.map((n) => [n, params.get(n)])), ...(p.byStore !== false ? { storeId } : {}), search: q || undefined, sort: params.get('sort'), dir: params.get('dir') };
  const list = useQuery({ queryKey: [p.path.split('/')[1], p.path, query, params.get('page')], queryFn: ({ signal }) => api.list<T>(p.path, { ...query, page: params.get('page') ?? 1, limit: 25 }, signal), placeholderData: keepPreviousData }), filtered = !!q || names.some((n) => params.get(n));
  const sort = params.get('sort'), dir = params.get('dir') === 'asc' ? 'asc' as const : 'desc' as const, save = async () => { setSaving(true); try { await api.download(p.path, query); } catch (e) { toast(errorText(e), true); } finally { setSaving(false); } };
  const tools = (p.search || p.filters?.length || filtered) && <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
    {p.search && <SearchBox className="w-full sm:w-72" label={p.search} value={text} onChange={(e) => setText(e.target.value)} />}
    {p.filters?.map((f) => (f.options ? <Picker key={f.name} label={f.label} className="max-sm:flex-1" value={params.get(f.name) ?? ''} onChange={(e) => set({ [f.name]: e.target.value })}><option value="">{f.all ?? f.label}</option>{f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Picker> : <label key={f.name} className="flex items-center gap-2 text-soft max-sm:flex-1">{f.label}<input type="date" value={params.get(f.name) ?? ''} onChange={(e) => set({ [f.name]: e.target.value })} className="field w-auto max-sm:flex-1" /></label>))}
    {filtered && <Button variant="quiet" onClick={() => { typed.current = ''; setText(''); set({ q: null, ...Object.fromEntries(names.map((n) => [n, null])) }); }}>Clear</Button>}
  </div>;
  const body = <>{tools}<DataTable label={p.title} columns={columns} rows={list.data?.data} rowKey={p.rowKey ?? ((r) => (r as { id: number }).id)} loading={list.isFetching && list.isPlaceholderData} error={list.error} onRetry={() => void list.refetch()} onOpen={p.onOpen ?? (p.open && ((r) => void go(p.open!(r))))} sort={sort ? { key: sort, dir } : undefined} onSort={(k, d) => set({ sort: k, dir: d })} meta={list.data?.meta} onPage={(n) => set({ page: n > 1 ? String(n) : null })} empty={filtered ? <div className="px-6 py-12 text-center"><p className="font-semibold">Nothing matches these filters</p><p className="mt-1 text-soft">Change or clear them to see more.</p></div> : p.empty} /></>;
  if (p.bare) return body;
  return <><PageHeader title={p.title} actions={<>{p.columns.length > 2 && <ColumnChoice columns={p.columns} hidden={hidden} onToggle={toggle} />}{p.csv && <Button icon={Download} busy={saving} onClick={() => void save()}>Export</Button>}{p.actions}</>}>{p.note}</PageHeader>{p.summary?.(list.data?.meta)}<div className="card overflow-hidden">{body}</div>{p.children}</>;
}

const stored = (title: string): string[] => { try { return JSON.parse(localStorage.getItem(`rf.cols.${title}`) ?? '[]'); } catch { return []; } };
/** Which columns this person wants to see, remembered on this computer. The first column names the row, so it stays. */
function ColumnChoice<T>({ columns, hidden, onToggle }: { columns: Column<T>[]; hidden: string[]; onToggle: (key: string) => void }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => { const away = (e: Event) => { if (box.current && !box.current.contains(e.target as Node)) box.current.open = false; }; document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away); }, []);
  return <details ref={box} className="relative max-sm:hidden" onKeyDown={(e) => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); } }}>
    <summary className="flex h-10 cursor-pointer list-none items-center gap-2 rounded-md border border-line bg-surface px-3 font-semibold hover:bg-hover [&::-webkit-details-marker]:hidden"><Columns3 className="size-4" aria-hidden />Columns</summary>
    <fieldset className="card absolute right-0 z-20 mt-1 w-56 space-y-1 p-3"><legend className="sr-only">Columns shown</legend>
      {columns.slice(1).map((c) => <label key={c.key} className="flex min-h-8 items-center gap-2"><input type="checkbox" checked={!hidden.includes(c.key)} onChange={() => onToggle(c.key)} className="size-4 accent-(--color-brand)" />{typeof c.header === 'string' && c.header ? c.header : c.key}</label>)}
    </fieldset>
  </details>;
}
