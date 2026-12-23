import type { UseQueryResult } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cx } from '@/utils/cx';
import { dateTime } from '@/utils/format';
import { Failed, sentence, Skeleton } from './ui';

export const Back = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="mb-3 -ml-1.5 inline-flex h-8 items-center gap-1.5 rounded-md px-1.5 font-semibold text-soft hover:text-text"><ArrowLeft className="size-4" aria-hidden />{children}</Link>;
/** Loading and failure for a page about one record. */
export function Load<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <div className="card"><Failed error={query.error} onRetry={() => void query.refetch()} /></div>;
  return <div role="status" aria-label="Loading"><Skeleton className="mb-6 h-9 w-64" /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-72 rounded-xl lg:col-span-2" /><Skeleton className="h-72 rounded-xl" /></div></div>;
}
export type Fact = [label: string, value: ReactNode, strong?: boolean] | false | '' | 0 | null | undefined;
export const Facts = ({ items, className }: { items: Fact[]; className?: string }) => <dl className={cx('space-y-2.5', className)}>{items.filter((i) => !!i).map(([k, v, strong], i) => <div key={i} className={cx('flex justify-between gap-4', strong && 'border-t border-line pt-2.5 font-semibold')}><dt className={strong ? '' : 'shrink-0 text-soft'}>{k}</dt><dd className="num min-w-0 text-right font-semibold break-words">{v ?? '–'}</dd></div>)}</dl>;
export interface Step { toStatus: string; note: string | null; actorName: string | null; at: string }
export const Timeline = ({ steps, timezone }: { steps: Step[]; timezone?: string }) => <ol className="space-y-4">{[...steps].reverse().map((s, i) => <li key={i} className="flex gap-3"><span aria-hidden className={cx('mt-1.5 size-2 shrink-0 rounded-full', i ? 'bg-line-strong' : 'bg-brand')} /><span><span className="font-semibold">{sentence(s.toStatus)}</span><span className="block text-xs text-soft">{dateTime(s.at, timezone)}{s.actorName && `, ${s.actorName}`}</span>{s.note && <span className="block">{s.note}</span>}</span></li>)}</ol>;
