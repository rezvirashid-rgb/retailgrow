import { Unsaved } from '@/components/unsaved';
import { OfflineSync } from '@/features/pos/use-offline';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, CheckCheck, ChevronDown, ChevronsUpDown, Clock, LogOut, Menu as MenuIcon, Monitor, Moon, Search, Store as StoreIcon, Sun, UserRound, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { NAV } from '@/app/nav';
import { useAuth, useSession } from '@/app/session';
import { setTheme, useTheme, type Theme } from '@/app/theme';
import { Mark, Wordmark } from '@/components/brand';
import { Menu, MenuItem } from '@/components/overlay';
import { Button, Empty, Failed, IconButton, Skeleton } from '@/components/ui';
import { FirstPassword } from '@/features/auth/pages';
import { useClock } from '@/features/people/clock';
import { api, type Reply } from '@/services/api';
import { cx } from '@/utils/cx';
import { ago } from '@/utils/format';
import { CommandPalette } from './CommandPalette';

export const useMenu = () => { const { can, me } = useSession(); return NAV.map((g) => ({ ...g, items: g.items.filter((i) => can(i.perm) && (!i.feature || me.plan.features.includes(i.feature))) })).filter((g) => g.items.length); };

export const AppShell = () => <Gate><Frame /></Gate>;
/** Lets only a signed-in person with their own password through. */
export function Gate({ children }: { children: ReactNode }) {
  const auth = useAuth(), at = useLocation();
  if (auth.status === 'loading') return <div className="grid min-h-dvh place-items-center" role="status" aria-label="Opening your shop"><Mark className="size-12 animate-pulse" /></div>;
  if (auth.status === 'failed') return <main className="grid min-h-dvh place-items-center"><Failed error={auth.error} onRetry={auth.retry} /></main>;
  if (auth.status === 'out') return <Navigate to={`/sign-in${at.pathname === '/' ? '' : `?to=${encodeURIComponent(at.pathname + at.search)}`}`} replace />;
  if (auth.me.user.mustChangePassword) return <FirstPassword />;
  return <>{children}<OfflineSync /></>;
}
function Frame() {
  const [nav, setNav] = useState(false), [finding, setFinding] = useState(false), at = useLocation(), menu = useMenu(), { me } = useSession();
  useEffect(() => setNav(false), [at.pathname]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFinding((f) => !f); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  // The most specific page wins, so /stock/transfers does not also light up /stock.
  const here = menu.flatMap((g) => g.items.map((i) => i.path)).filter((p) => at.pathname === p || (p !== '/' && at.pathname.startsWith(`${p}/`))).sort((a, b) => b.length - a.length)[0];
  const [folds, setFolds] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('rf-menu') ?? '{}'); } catch { return {}; } }), fold = (g: string, open: boolean) => { const n = { ...folds, [g]: open }; setFolds(n); localStorage.setItem('rf-menu', JSON.stringify(n)); };
  useEffect(() => { document.querySelector('nav[aria-label=Main] [aria-current=page]')?.scrollIntoView({ block: 'nearest' }); }, [here]);
  const first = menu[0]?.items[0]?.path, allowed = at.pathname !== '/' || menu.some((g) => g.items.some((i) => i.path === '/'));
  return (
    <div className="lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <a href="#content" className="sr-only z-50 rounded-md bg-brand px-4 py-2 font-semibold text-on-brand focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>
      {nav && <div className="fixed inset-0 z-30 bg-ink-950/45 backdrop-blur-[2px] lg:hidden" onClick={() => setNav(false)} />}
      <aside className={cx('fixed inset-y-0 left-0 z-40 flex w-[15.5rem] flex-col bg-plane transition-transform duration-300 ease-out max-lg:border-r max-lg:border-line lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0', nav ? 'visible translate-x-0' : 'max-lg:invisible -translate-x-full')}>
        <div className="flex h-16 items-center justify-between pr-2 pl-5"><Wordmark name={me.appName} /><IconButton className="lg:hidden" label="Close menu" icon={X} onClick={() => setNav(false)} /></div>
        <nav aria-label="Main" className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3">
          {menu.map((g) => { const mine = g.items.some((i) => i.path === here), shown = mine || (folds[g.group] ?? (g.group === 'Overview' || g.group === 'Sales')); return <div key={g.group}>
            <button type="button" aria-expanded={shown} onClick={() => fold(g.group, !shown)} className="mb-0.5 flex h-7 w-full items-center justify-between rounded-md px-2.5 text-xs font-semibold text-soft hover:text-text">{g.group}<ChevronDown className={cx('size-3.5 transition-transform', !shown && '-rotate-90')} aria-hidden /></button>
            {shown && <ul className="space-y-0.5">{g.items.map(({ path, label, icon: Icon }) => <li key={path}><Link to={path} aria-current={path === here ? 'page' : undefined} className={cx('group flex h-9 items-center gap-3 rounded-md px-2.5 font-semibold transition-colors', path === here ? 'bg-brand text-on-brand' : 'text-soft hover:bg-brand-soft hover:text-text')}><Icon className="size-[1.0625rem]" strokeWidth={2} aria-hidden />{label}</Link></li>)}</ul>}</div>; })}
        </nav>
        <UserMenu />
      </aside>
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-transparent bg-plane/85 px-4 backdrop-blur-md sm:px-8">
          <IconButton className="lg:hidden" label="Open menu" icon={MenuIcon} onClick={() => setNav(true)} />
          <StorePicker />
          <button type="button" onClick={() => setFinding(true)} className="ml-auto flex h-10 items-center gap-2 rounded-md border border-line bg-surface pr-1.5 pl-3 text-faint transition-colors hover:border-line-strong hover:text-soft sm:w-64">
            <Search className="size-4" aria-hidden /><span className="max-sm:sr-only">Search</span><kbd className="ml-auto rounded border border-line bg-sunken px-1.5 font-sans text-2xs font-semibold max-sm:hidden">{/Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <Notifications />
        </header>
        <Unsaved />
        <main id="content" tabIndex={-1} className="mx-auto w-full max-w-[88rem] flex-1 px-4 pt-4 pb-16 outline-none sm:px-8">{allowed ? <Outlet /> : first ? <Navigate to={first} replace /> : <Empty className="py-24" title="Nothing to open yet">Your role has no pages. Ask an administrator to check your access.</Empty>}</main>
      </div>
      {finding && <CommandPalette onClose={() => setFinding(false)} />}
    </div>
  );
}

function StorePicker() {
  const { me, storeId, setStoreId } = useSession(), chosen = me.stores.find((s) => s.id === storeId);
  if (me.stores.length < 2) return <p className="flex items-center gap-2 px-1 font-semibold"><StoreIcon className="size-4 text-faint" aria-hidden />{me.stores[0]?.name ?? 'No store'}</p>;
  return (
    <Menu label="Store" align="start" className="w-72" trigger={(p) => <button type="button" {...p} className="flex h-10 min-w-0 items-center gap-2 rounded-md px-2.5 font-semibold transition-colors hover:bg-surface"><StoreIcon className="size-4 shrink-0 text-brand-text" aria-hidden /><span className="truncate">{chosen?.name ?? 'All stores'}</span>{chosen && <span className="font-medium text-faint max-sm:hidden">{chosen.currencyCode}</span>}<ChevronsUpDown className="size-3.5 shrink-0 text-faint" aria-hidden /></button>}>
      {(close) => <>{[null, ...me.stores].map((s) => <MenuItem key={s?.id ?? 0} active={(s?.id ?? null) === storeId} onClick={() => { setStoreId(s?.id ?? null); close(); }}><span className="min-w-0 flex-1"><span className="block truncate">{s?.name ?? 'All stores'}</span><span className="block text-xs font-normal text-faint">{s ? `${s.country.name}, ${s.currencyCode}` : `${me.stores.length} stores`}</span></span>{(s?.id ?? null) === storeId && <Check className="size-4" aria-hidden />}</MenuItem>)}</>}
    </Menu>
  );
}

const THEMES: [Theme, string, typeof Sun][] = [['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'Match device', Monitor]];
function UserMenu() {
  const { me, signOut } = useSession(), theme = useTheme(), go = useNavigate(), clock = useClock();
  return (
    <div className="border-t border-line p-3 [&_[role=menu]]:bottom-full [&_[role=menu]]:mb-2 [&_[role=menu]]:w-full">
      <Menu label="Account" align="start" trigger={(p) => <button type="button" {...p} className="flex w-full items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-brand-soft"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-copper-100 text-xs font-bold text-copper-800 dark:bg-copper-900 dark:text-copper-200" aria-hidden>{me.user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}</span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{me.user.name}</span><span className="block truncate text-xs text-faint">{me.tenant.name}</span></span><ChevronsUpDown className="size-3.5 text-faint" aria-hidden /></button>}>
        {(close) => <>
          <div className="flex gap-1 rounded-md bg-sunken p-1" role="group" aria-label="Appearance">{THEMES.map(([t, label, Icon]) => <button key={t} type="button" role="menuitemradio" aria-checked={theme === t} aria-label={label} title={label} onClick={() => setTheme(t)} className={cx('grid h-8 flex-1 place-items-center rounded-[0.4rem]', theme === t ? 'bg-surface text-brand-text shadow-card' : 'text-faint hover:text-text')}><Icon className="size-4" aria-hidden /></button>)}</div>
          <div className="my-1.5 border-t border-line" />
          <MenuItem onClick={() => { close(); void go('/account'); }}><UserRound className="size-4 text-faint" aria-hidden />My account</MenuItem>
          {clock.ready && <MenuItem onClick={() => { close(); void clock.toggle(); }}><Clock className="size-4 text-faint" aria-hidden />{clock.on ? 'Clock out' : 'Clock in'}</MenuItem>}
          <MenuItem onClick={() => { close(); void signOut(); }}><LogOut className="size-4 text-faint" aria-hidden />Sign out</MenuItem>
        </>}
      </Menu>
    </div>
  );
}

interface Notice { id: number; type: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }
function Notifications() {
  const go = useNavigate(), client = useQueryClient();
  const unread = useQuery({ queryKey: ['notifications', 'unread'], queryFn: async () => Number((await api.list('/notifications', { limit: 1 })).meta?.unread ?? 0), refetchInterval: 60_000 });
  const read = useMutation({ mutationFn: (ids: number[] | null) => api.post('/notifications/read', { ids }), onSuccess: () => client.invalidateQueries({ queryKey: ['notifications'] }) });
  const n = unread.data ?? 0;
  return (
    <Menu label="Notifications" panel className="w-[min(24rem,calc(100vw-2rem))] p-0" trigger={(p) => <IconButton {...p} label={n ? `Notifications, ${n} unread` : 'Notifications'} icon={Bell}>{n > 0 && <span className="num absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-copper-600 px-1 text-[0.625rem] font-bold text-white" aria-hidden>{n > 99 ? '99+' : n}</span>}</IconButton>}>
      {(close) => <NoticeList onOpen={(x) => { close(); if (!x.readAt) read.mutate([x.id]); if (x.link) void go(x.link); }} onAll={n ? () => read.mutate(null) : undefined} />}
    </Menu>
  );
}
function NoticeList({ onOpen, onAll }: { onOpen: (n: Notice) => void; onAll?: () => void }) {
  const q = useInfiniteQuery({ queryKey: ['notifications', 'list'], queryFn: ({ pageParam, signal }) => api.list<Notice>('/notifications', { page: pageParam, limit: 15 }, signal), initialPageParam: 1, getNextPageParam: (l: Reply<Notice[]>) => (l.meta && l.meta.page * l.meta.limit < l.meta.total ? l.meta.page + 1 : undefined) });
  const rows = q.data?.pages.flatMap((p) => p.data);
  return (
    <>
      <div className="flex h-12 items-center justify-between border-b border-line pr-2 pl-4"><h2 className="font-semibold">Notifications</h2>{onAll && <Button size="sm" variant="quiet" icon={CheckCheck} onClick={onAll}>Mark all read</Button>}</div>
      <div className="max-h-[26rem] overflow-y-auto p-1.5">
        {q.error && !rows ? <Failed className="py-8" error={q.error} onRetry={() => void q.refetch()} /> : !rows ? <div className="space-y-4 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div> : !rows.length ? <Empty className="py-10" icon={Bell} title="You are up to date" /> : rows.map((x) => (
          <MenuItem key={x.id} role={undefined} data-item className="items-start" onClick={() => onOpen(x)}><span className={cx('mt-1.5 size-2 shrink-0 rounded-full', x.readAt ? 'bg-transparent' : 'bg-accent')}>{!x.readAt && <span className="sr-only">Unread</span>}</span><span className="min-w-0 flex-1"><span className={cx('block', x.readAt && 'text-soft')}>{x.title}</span>{x.body && <span className="block text-xs font-normal text-soft">{x.body}</span>}<span className="block text-xs font-normal text-faint">{ago(x.createdAt)}</span></span></MenuItem>))}
        {q.hasNextPage && <Button size="sm" variant="quiet" className="w-full" busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Show older</Button>}
      </div>
    </>
  );
}
