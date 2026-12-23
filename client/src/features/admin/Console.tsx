import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Globe, LayoutDashboard, LogOut, Package } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { Wordmark } from '@/components/brand';
import { Dialog } from '@/components/overlay';
import { Load } from '@/components/record';
import { Badge, Button, Card, Form, IconButton, Input, PageHeader } from '@/components/ui';
import { PasswordInput } from '@/features/auth/pages';
import { cx } from '@/utils/cx';
import { count, dateTime } from '@/utils/format';
import { admin, leave, whenExpired } from './api';

const PAGES = [['/admin', 'Overview', LayoutDashboard], ['/admin/businesses', 'Businesses', Building2], ['/admin/countries', 'Countries', Globe], ['/admin/plans', 'Plans', Package]] as const;
const Fields = ({ onDone }: { onDone: (name: string) => void }) => <Form onSubmit={async (v) => onDone(await admin.signIn(v.email, v.password))}>{(busy) => <><Input label="Email" name="email" type="email" autoComplete="username" required autoFocus /><PasswordInput label="Password" name="password" autoComplete="current-password" /><Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">Sign in</Button></>}</Form>;
export function Console() {
  const [name, setName] = useState<string | null>(null), [late, setLate] = useState(false), at = useLocation().pathname, client = useQueryClient();
  const clear = () => client.removeQueries({ queryKey: ['admin'] }), out = () => { leave(); setName(null); setLate(false); clear(); };
  useEffect(() => { whenExpired(() => setLate(true)); return () => { whenExpired(() => {}); leave(); client.removeQueries({ queryKey: ['admin'] }); }; }, [client]);
  if (!name) return <main className="grid min-h-dvh place-items-center bg-plane px-4"><div className="w-full max-w-[25rem]"><Wordmark className="mb-6" /><div className="card p-7"><h1 className="font-display text-2xl font-semibold tracking-[-0.025em]">Platform console</h1><p className="mt-1 mb-6 text-soft">For the people who run this service. Shops <Link to="/sign-in" className="font-semibold text-brand-text underline underline-offset-4">sign in here</Link>.</p><Fields onDone={setName} /></div></div></main>;
  const here = [...PAGES].reverse().find(([p]) => at === p || at.startsWith(`${p}/`))?.[0];
  return <div className="min-h-dvh">
    <a href="#content" className="sr-only z-50 rounded-md bg-brand px-4 py-2 font-semibold text-on-brand focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>
    <header className="sticky top-0 z-20 border-b border-line bg-plane/90 backdrop-blur-md"><div className="mx-auto flex max-w-[80rem] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-8"><Wordmark /><Badge tone="accent">Platform</Badge>
      <nav aria-label="Main" className="flex gap-1 max-md:order-last max-md:w-full max-md:overflow-x-auto">{PAGES.map(([p, label, Icon]) => <Link key={p} to={p} aria-current={p === here ? 'page' : undefined} className={cx('flex h-9 items-center gap-2 rounded-md px-3 font-semibold whitespace-nowrap transition-colors', p === here ? 'bg-brand text-on-brand' : 'text-soft hover:bg-brand-soft hover:text-text')}><Icon className="size-4" aria-hidden />{label}</Link>)}</nav>
      <span className="ml-auto text-soft">{name}</span><IconButton label="Sign out" icon={LogOut} onClick={out} /></div></header>
    <main id="content" tabIndex={-1} className="mx-auto max-w-[80rem] px-4 pt-8 pb-16 outline-none sm:px-8"><Outlet /></main>
    {late && <Dialog open size="sm" title="Sign in again" onClose={out}><p className="mb-4 text-soft">You were signed out after 15 minutes. What you typed on this page is still here.</p><Fields onDone={(n) => { setName(n); setLate(false); void client.invalidateQueries({ queryKey: ['admin'] }); }} /></Dialog>}
  </div>;
}
interface Health { activeTenants: number; tenants: number; stores: number; users: number; outboxPending: number; failedJobs: number; recentFailures: { id: number; jobName: string; tenantId: number | null; attempts: number; error: string | null; startedAt: string }[] }
const Tile = ({ label, value, note, bad }: { label: string; value: number; note?: string; bad?: boolean }) => <div className="card p-5"><p className="font-semibold text-soft">{label}</p><p className="mt-2 font-display text-[1.75rem] leading-9 font-semibold tracking-[-0.025em]">{count(value)}</p>{note && <p className={cx('mt-1 text-xs', bad ? 'font-semibold text-bad-text' : 'text-faint')}>{note}</p>}</div>;
export function Overview() {
  const q = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => admin.get<Health>('/overview'), refetchInterval: 60_000 });
  return <><PageHeader title="Overview">Every business on this service, and whether background work is keeping up.</PageHeader><Load query={q}>{(d) => <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5"><Tile label="Active businesses" value={d.activeTenants} note={`of ${count(d.tenants)}`} /><Tile label="Stores" value={d.stores} /><Tile label="People" value={d.users} /><Tile label="Messages waiting" value={d.outboxPending} note={d.outboxPending > 1000 ? 'Is the worker running?' : 'Sent by the worker'} bad={d.outboxPending > 1000} /><Tile label="Failed jobs" value={d.failedJobs} note="In the last 24 hours" bad={d.failedJobs > 0} /></div>
    <Card title="Latest failures" note="Background work that gave up">{d.recentFailures.length ? <ul className="divide-y divide-line">{d.recentFailures.map((f) => <li key={f.id} className="flex flex-wrap gap-x-6 gap-y-1 py-3 first:pt-0 last:pb-0"><span className="w-56 font-semibold">{f.jobName}{f.tenantId && <span className="block text-xs font-normal text-soft">Business {f.tenantId}</span>}</span><span className="min-w-64 flex-1 text-soft">{f.error}</span><span className="text-xs text-faint">{dateTime(f.startedAt)}, {f.attempts} {f.attempts === 1 ? 'try' : 'tries'}</span></li>)}</ul> : <p className="text-soft">Nothing has failed.</p>}</Card></div>}</Load></>;
}
