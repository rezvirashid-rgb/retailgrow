import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CornerDownLeft, Search } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '@/services/api';
import { cx } from '@/utils/cx';
import { errorText, sentence } from '@/components/ui';
import { useMenu } from './AppShell';

interface Hit { type: string; id: number; title: string; detail: string | null }
/** Where each kind of record opens. A kind without a page yet is left out of the results. */
export const RECORD_PATH: Record<string, (h: Hit) => string> = { INVOICE: (h) => `/sales/${h.id}`, ORDER: (h) => `/orders/${h.id}`, CUSTOMER: (h) => `/customers/${h.id}`, SUPPLIER: (h) => `/suppliers/${h.id}`, PURCHASE_ORDER: (h) => `/purchase-orders/${h.id}`, PRODUCT: (h) => `/products/${h.id}`, COMPLAINT: (h) => `/complaints/${h.id}` };
/** Ctrl K: jump to a page or find a record without leaving the keyboard. */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const go = useNavigate(), menu = useMenu(), [text, setText] = useState(''), [at, setAt] = useState(0), ref = useRef<HTMLDialogElement>(null), q = useDeferredValue(text.trim());
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => setAt(0), [q]);
  const found = useQuery({ queryKey: ['search', q], queryFn: ({ signal }) => api.get<Hit[]>('/search', { q }, signal), enabled: q.length >= 2, placeholderData: keepPreviousData });
  const pages = menu.flatMap((g) => g.items.map((i) => ({ key: i.path, title: i.label, note: g.group, to: i.path }))).filter((p) => p.title.toLowerCase().includes(q.toLowerCase()));
  const records = q.length >= 2 ? (found.data ?? []).filter((h) => RECORD_PATH[h.type]).map((h) => ({ key: `${h.type}${h.id}`, title: h.title, note: [sentence(h.type), h.detail].filter(Boolean).join(', '), to: RECORD_PATH[h.type](h) })) : [];
  const all = [...records, ...pages], open = (to: string) => { onClose(); void go(to); };
  return (
    <dialog ref={ref} aria-label="Search" onClose={onClose} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl animate-rise overflow-hidden rounded-2xl border border-line bg-raised p-0 shadow-modal">
      <div className="flex items-center gap-3 border-b border-line px-4"><Search className="size-4 text-faint" aria-hidden />
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} role="combobox" aria-expanded aria-controls="palette-results" aria-activedescendant={all[at] ? `hit-${at}` : undefined} aria-label="Search pages and records" placeholder="Search pages, customers, invoices, products" className="h-14 flex-1 bg-transparent text-base outline-none"
          onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (all.length) setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length); } if (e.key === 'Enter' && all[at]) { e.preventDefault(); open(all[at].to); } }} /></div>
      <ul id="palette-results" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-2">
        {all.map((x, i) => <li key={x.key} id={`hit-${i}`} role="option" aria-selected={i === at} ref={i === at ? (n) => n?.scrollIntoView({ block: 'nearest' }) : undefined} onMouseMove={() => setAt(i)} onClick={() => open(x.to)} className={cx('flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5', i === at && 'bg-brand-soft')}><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{x.title}</span><span className="block truncate text-xs text-faint">{x.note}</span></span>{i === at && <CornerDownLeft className="size-4 text-brand-text" aria-hidden />}</li>)}
        {!all.length && <li className="px-3 py-8 text-center text-soft">{found.error ? errorText(found.error) : found.isFetching ? 'Searching' : `Nothing matches “${text}”`}</li>}
      </ul>
    </dialog>
  );
}
