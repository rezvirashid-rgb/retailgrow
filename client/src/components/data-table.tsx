import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Meta } from '@/services/api';
import { cx } from '@/utils/cx';
import { Empty, Failed, IconButton, Skeleton } from './ui';

export interface Column<T> { key: string; header: ReactNode; cell: (row: T) => ReactNode; align?: 'right'; /** Server sort key. */ sort?: string; className?: string }
interface Props<T> { label: string; columns: Column<T>[]; rows: T[] | undefined; rowKey: (row: T) => string | number; loading?: boolean; error?: unknown; onRetry?: () => void; onOpen?: (row: T) => void; empty?: ReactNode; sort?: { key: string; dir: 'asc' | 'desc' }; onSort?: (key: string, dir: 'asc' | 'desc') => void; meta?: Meta | null; onPage?: (page: number) => void }
export function DataTable<T>({ label, columns, rows, rowKey, loading, error, onRetry, onOpen, empty, sort, onSort, meta, onPage }: Props<T>) {
  if (error && !rows) return <Failed error={error} onRetry={onRetry} />;
  if (rows && !rows.length && !loading) return <>{empty ?? <Empty icon={Inbox} title="Nothing here yet" />}</>;
  const pages = meta ? Math.max(1, Math.ceil(meta.total / meta.limit)) : 1;
  return (
    <>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
        <table className={cx('w-full border-collapse text-left transition-opacity', loading && rows && 'opacity-60')} aria-busy={loading || undefined}>
          <thead><tr className="border-b border-line">{columns.map((c) => {
            const on = c.sort && sort?.key === c.sort, Arrow = sort?.dir === 'asc' ? ArrowUp : ArrowDown;
            return <th key={c.key} scope="col" aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined} className={cx('h-10 px-3 text-xs font-semibold whitespace-nowrap text-faint first:pl-5 last:pr-5', c.align === 'right' && 'text-right')}>
              {c.sort && onSort ? <button type="button" onClick={() => onSort(c.sort!, on && sort!.dir === 'desc' ? 'asc' : 'desc')} className="inline-flex items-center gap-1 hover:text-text">{c.header}{on && <Arrow className="size-3" aria-hidden />}</button> : c.header}</th>;
          })}</tr></thead>
          <tbody>{rows ? rows.map((r) => (
            <tr key={rowKey(r)} onClick={onOpen && ((e) => { if (!(e.target as HTMLElement).closest('a,button,input')) onOpen(r); })} className={cx('border-b border-line transition-colors last:border-0', onOpen && 'cursor-pointer hover:bg-hover')}>
              {columns.map((c) => <td key={c.key} className={cx('h-13 px-3 first:pl-5 last:pr-5', c.align === 'right' && 'num text-right', c.className)}>{c.cell(r)}</td>)}
            </tr>)) : Array.from({ length: 6 }, (_, i) => <tr key={i} className="border-b border-line last:border-0">{columns.map((c) => <td key={c.key} className="h-13 px-3 first:pl-5 last:pr-5"><Skeleton className={cx('h-3.5', c.align === 'right' ? 'ml-auto w-14' : 'w-3/5 min-w-16')} /></td>)}</tr>)}
          </tbody>
        </table>
      </div>
      {meta && onPage && meta.total > 0 && <nav aria-label={`${label} pages`} className="flex items-center justify-between border-t border-line py-2.5 pr-3 pl-5 text-soft"><span className="num">{((meta.page - 1) * meta.limit + 1).toLocaleString()} to {Math.min(meta.page * meta.limit, meta.total).toLocaleString()} of {meta.total.toLocaleString()}</span>
        <span className="flex gap-1"><IconButton size="sm" label="Previous page" icon={ChevronLeft} disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)} /><IconButton size="sm" label="Next page" icon={ChevronRight} disabled={meta.page >= pages} onClick={() => onPage(meta.page + 1)} /></span></nav>}
    </>
  );
}
