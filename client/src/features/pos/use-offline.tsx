import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudOff, CloudUpload, Printer, RefreshCw, Send, TriangleAlert, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useSession, type Store } from '@/app/session';
import { printCopy } from '@/components/invoice';
import { Dialog, toast } from '@/components/overlay';
import { Alert, Badge, Button, Empty, errorText, IconButton } from '@/components/ui';
import { ApiError } from '@/services/api';
import { useConnected } from '@/services/connection';
import { loadKit, onQueue, prepare, queued, sync, unstick, type Kit, type Queued } from '@/services/offline-store';
import { cx } from '@/utils/cx';
import { ago, dateTime, money } from '@/utils/format';
import type { Terminal } from './till';

/** Sales waiting on this device. */
export function useQueued() {
  const { me } = useSession(), client = useQueryClient(), q = useQuery({ queryKey: ['offline-queue', me.tenant.id], queryFn: () => queued(me.tenant.id), staleTime: Infinity });
  useEffect(() => onQueue(() => void client.invalidateQueries({ queryKey: ['offline-queue'] })), [client]);
  return q.data ?? [];
}
/** Sends waiting sales whenever there is a connection. Runs on every page, not only at the till. */
export function OfflineSync() {
  const { me } = useSession(), up = useConnected(), client = useQueryClient(), id = me.tenant.id;
  useEffect(() => {
    if (!up || !('indexedDB' in window)) return; let on = true;
    const go = async () => { const n = await sync(id).catch(() => 0); if (n && on) { toast(n === 1 ? '1 offline sale sent' : `${n} offline sales sent`); for (const k of ['sales', 'shift-report', 'pos-items', 'stock', 'dashboard']) void client.invalidateQueries({ queryKey: [k] }); } };
    void go(); const t = setInterval(go, 30_000), off = onQueue(() => void go()); return () => { on = false; clearInterval(t); off(); };
  }, [up, id, client]);
  return null;
}

export interface Offline { connected: boolean; allowed: boolean; ready: boolean; kit: () => Promise<Kit>; preparedAt: string | null; problem: string | null; taken: boolean; busy: boolean; refresh: (takeOver?: boolean) => Promise<void>; waiting: Queued[] }
/** Keeps this till ready to sell alone: a copy of the catalogue, prices and tax, and an invoice series of its own. */
export function useOffline(store: Store, till: Terminal): Offline {
  const client = useQueryClient(), connected = useConnected(), allowed = store.country.offlineSales && 'indexedDB' in window, [error, setError] = useState<unknown>(null), [busy, setBusy] = useState(false);
  const saved = useQuery({ queryKey: ['offline-kit', till.id], queryFn: () => loadKit(store.id, till.id), enabled: allowed, staleTime: Infinity, gcTime: Infinity });
  const refresh = useCallback(async (takeOver = false) => {
    setBusy(true); try { await prepare(store.id, till.id, takeOver); setError(null); await client.invalidateQueries({ queryKey: ['offline-kit', till.id] }); } catch (e) { if (!(e instanceof ApiError && e.status === 0)) setError(e); } finally { setBusy(false); }
  }, [client, store.id, till.id]);
  useEffect(() => { if (!allowed || !connected) return; void refresh(); const t = setInterval(() => void refresh(), 20 * 60_000); return () => clearInterval(t); }, [allowed, connected, refresh]);
  const taken = error instanceof ApiError && error.code === 'DEVICE_IN_USE', waiting = useQueued().filter((s) => s.terminalId === till.id);
  return { connected, allowed, ready: allowed && !!saved.data && !taken, preparedAt: saved.data?.bundle.preparedAt ?? null, problem: error ? errorText(error) : null, taken, busy, refresh, waiting,
    kit: useCallback(async () => { const k = saved.data ?? (await loadKit(store.id, till.id)); if (!k) throw new Error('This till is not set up to sell without a connection yet'); return k; }, [saved.data, store.id, till.id]) };
}

export function OfflineBadge({ off, onOpen }: { off: Offline; onOpen: () => void }) {
  const left = off.waiting.filter((s) => s.state !== 'SENT').length, stuck = off.waiting.some((s) => s.state === 'STUCK');
  if (off.connected && !left && !off.problem) return null;
  const [Icon, text, tone] = !off.connected ? (off.ready ? [WifiOff, left ? `Selling offline, ${left} to send` : 'Selling offline', 'warn'] as const : [CloudOff, 'No connection', 'bad'] as const) : stuck ? [TriangleAlert, 'Offline sales need attention', 'bad'] as const : left ? [CloudUpload, `Sending ${left}`, 'warn'] as const : [CloudOff, 'Not ready for offline', 'warn'] as const;
  return <button type="button" onClick={onOpen} className={cx('ml-1 inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold', tone === 'warn' ? 'bg-warn-soft text-warn-text' : 'bg-bad-soft text-bad-text')}><Icon className="size-3.5" aria-hidden /><span role="status" className="max-sm:sr-only">{text}</span></button>;
}
export function OfflineDialog({ off, store, onClose }: { off: Offline; store: Store; onClose: () => void }) {
  const { me } = useSession(), list = off.waiting, left = list.filter((s) => s.state !== 'SENT'), fmt = store.country.currency;
  return (
    <Dialog open size="md" title="Selling without a connection" onClose={onClose} footer={off.connected && left.length > 0 ? <Button variant="primary" icon={Send} onClick={async () => { await unstick(me.tenant.id); await sync(me.tenant.id); }}>Send now</Button> : undefined}>
      {!off.allowed ? <Alert tone="warn">Selling offline is off for {store.country.name}. Wait for the connection to come back.</Alert> : off.taken ? <Alert tone="warn" title="Another device sells offline on this till" action={<Button size="sm" busy={off.busy} onClick={() => void off.refresh(true)}>Use this device</Button>}>If you replaced the device, use this one instead. Its invoices get a new number series.</Alert> : off.problem ? <Alert tone="bad" action={<Button size="sm" busy={off.busy} onClick={() => void off.refresh()}>Try again</Button>}>{off.problem}</Alert>
        : off.ready ? <div className="flex items-center gap-3"><p className="flex-1 text-soft">Products and prices were saved here {ago(off.preparedAt!)}. Points, credit, returns and supervisor approval need a connection.</p>{off.connected && <IconButton icon={RefreshCw} label="Save the latest products and prices" disabled={off.busy} onClick={() => void off.refresh()} />}</div> : <Alert tone="warn">This till was not saved for offline selling before the connection was lost.</Alert>}
      <h3 className="mt-5 mb-1 font-semibold">Recent offline sales</h3>
      {!list.length ? <Empty className="py-6" title="No offline sales on this till" /> : <ul className="divide-y divide-line">{list.slice(0, 50).map((s) => <li key={s.clientRef} className="flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1"><span className="num block truncate font-semibold">{s.document.number}</span><span className="block text-xs text-soft">{dateTime(s.at, store.timezone)}{s.error && <span className="text-bad-text">, {s.error}</span>}</span></span><span className="num font-semibold">{money(s.document.total, fmt)}</span><Badge tone={s.state === 'SENT' ? 'good' : s.state === 'STUCK' ? 'bad' : 'warn'} dot>{s.state === 'SENT' ? 'Sent' : s.state === 'STUCK' ? 'Refused' : 'Waiting'}</Badge><IconButton icon={Printer} label={`Print ${s.document.number} again`} onClick={() => printCopy({ document: s.document, copy: 2, label: 'Copy' }, 'receipt')} /></li>)}</ul>}
    </Dialog>
  );
}
