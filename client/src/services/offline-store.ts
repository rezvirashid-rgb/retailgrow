import type { InvoiceDocument, Offer, CountryPack, TaxRule } from '@rf/shared';
import { openDB, type DBSchema } from 'idb';
import type { Category, Sellable } from '@/features/pos/cart';
import { api, ApiError } from './api';
import { isUp } from './connection';

/** What the server hands a till so it can sell alone. */
export interface Bundle {
  preparedAt: string; storeId: number; terminal: { id: number; code: string; name: string }; series: string; fiscalYear: CountryPack['fiscalYear']; numberFormat: string; next: Record<string, number>;
  pack: CountryPack; entity: Record<string, any>; store: Record<string, any> & { timezone: string; jurisdictions: string[] | null }; tax: { rules: TaxRule[]; nonTaxableCodes: string[] };
  offers: (Offer & { isAutomatic: boolean; startsAt: string; endsAt: string | null })[]; limits: { maxDiscountPct: number };
}
export interface Item extends Sellable { taxCode: string; hsCode: string | null; categoryIds: number[] }
export interface Kit { bundle: Bundle; items: Item[]; categories: Category[] }
export interface Queued { clientRef: string; tenantId: number; storeId: number; terminalId: number; seq: number; state: 'WAITING' | 'SENT' | 'STUCK'; at: string; body: Record<string, any>; document: InvoiceDocument; error: string | null; result: { saleId: number | null; exceptions: string[] } | null }
interface Schema extends DBSchema {
  bundles: { key: number; value: { terminalId: number; bundle: Bundle; categories: Category[] } }; items: { key: [number, number]; value: Item & { storeId: number } };
  queue: { key: string; value: Queued }; meta: { key: string; value: string };
}
const db = () => (opened ??= openDB<Schema>('rf-offline', 1, { upgrade(d) { d.createObjectStore('bundles', { keyPath: 'terminalId' }); d.createObjectStore('items', { keyPath: ['storeId', 'variantId'] }); d.createObjectStore('queue', { keyPath: 'clientRef' }); d.createObjectStore('meta'); } }));
let opened: ReturnType<typeof openDB<Schema>> | undefined;
const listeners = new Set<() => void>(), changed = () => { for (const l of listeners) l(); };
export const onQueue = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The device number sits next to the invoice counter, so if the browser loses one it loses both, and the server starts a new series. */
async function device() { const d = await db(), id = await d.get('meta', 'device'); if (id) return id; const made = crypto.randomUUID(); await d.put('meta', made, 'device'); return made; }
export async function prepare(storeId: number, terminalId: number, takeOver = false): Promise<Bundle> {
  const bundle = await api.post<Bundle>('/pos/offline', { terminalId, deviceId: await device(), takeOver }, undefined, storeId), items: Item[] = [];
  for (let after = 0; ;) { const page = await api.get<Item[]>('/pos/catalog', { after }); items.push(...page); if (page.length < 1000) break; after = page[page.length - 1].variantId; }
  const categories = await api.get<Category[]>('/categories'), d = await db(), tx = d.transaction(['bundles', 'items'], 'readwrite'), old = await tx.objectStore('bundles').get(terminalId);
  // Numbers used here but not yet sent are unknown to the server, so the higher count wins.
  if (old?.bundle.series === bundle.series) for (const [fy, n] of Object.entries(old.bundle.next)) bundle.next[fy] = Math.max(n, bundle.next[fy] ?? 1);
  await tx.objectStore('items').delete(IDBKeyRange.bound([storeId, 0], [storeId, Number.MAX_SAFE_INTEGER]));
  for (const i of items) void tx.objectStore('items').put({ ...i, storeId });
  void tx.objectStore('bundles').put({ terminalId, bundle, categories }); await tx.done;
  void navigator.storage?.persist?.(); return bundle;
}
export async function loadKit(storeId: number, terminalId: number): Promise<Kit | null> {
  const d = await db(), b = await d.get('bundles', terminalId); if (!b || b.bundle.storeId !== storeId) return null;
  return { bundle: b.bundle, categories: b.categories, items: await d.getAll('items', IDBKeyRange.bound([storeId, 0], [storeId, Number.MAX_SAFE_INTEGER])) };
}
/** Takes the next number and stores the sale in one step. Neither can happen without the other, even in two tabs or a power cut. */
export async function record(terminalId: number, fy: string, make: (seq: number) => Omit<Queued, 'state' | 'error' | 'result' | 'seq'>): Promise<Queued> {
  const tx = (await db()).transaction(['bundles', 'queue', 'items'], 'readwrite', { durability: 'strict' }), b = (await tx.objectStore('bundles').get(terminalId))!, seq = b.bundle.next[fy] ?? 1, made = make(seq);
  const had = await tx.objectStore('queue').get(made.clientRef); if (had) { await tx.done; return had; }
  const sale: Queued = { ...made, seq, state: 'WAITING', error: null, result: null };
  b.bundle.next[fy] = seq + 1; void tx.objectStore('bundles').put(b); void tx.objectStore('queue').add(sale);
  for (const l of sale.body.items as { variantId: number; quantity: string }[]) { const i = await tx.objectStore('items').get([sale.storeId, l.variantId]); if (i?.trackStock) await tx.objectStore('items').put({ ...i, available: String(Number(i.available) - Number(l.quantity)) }); }
  await tx.done; changed(); return sale;
}
export const queued = async (tenantId: number) => (await (await db()).getAll('queue')).filter((s) => s.tenantId === tenantId).sort((a, b) => b.at.localeCompare(a.at));

/** Sends what is waiting, oldest first. Safe to run at any time and in any number of tabs: the server keeps one sale per reference. */
export async function sync(tenantId: number): Promise<number> {
  const run = async () => {
    const d = await db(); let sent = 0;
    for (const s of (await queued(tenantId)).reverse()) {
      if (s.state === 'SENT') { if (Date.now() - Date.parse(s.at) > 7 * 864e5) await d.delete('queue', s.clientRef); continue; }
      if (s.state !== 'WAITING') continue; if (!isUp()) break;
      try { const r = await api.post<{ saleId: number | null; exceptions: string[] }>('/pos/offline/sales', s.body, undefined, s.storeId); await d.put('queue', { ...s, state: 'SENT', error: null, result: r }); sent++; }
      catch (e) {
        const refused = e instanceof ApiError && [400, 404, 422].includes(e.status);
        await d.put('queue', { ...s, state: refused ? 'STUCK' : 'WAITING', error: e instanceof ApiError && e.status === 0 ? null : e instanceof Error ? e.message : String(e) }); changed(); if (!refused) break;
      }
      changed();
    }
    return sent;
  };
  return navigator.locks ? (await navigator.locks.request('rf-sync', { ifAvailable: true }, (l) => (l ? run() : 0))) : run();
}
export async function unstick(tenantId: number) { const d = await db(); for (const s of await queued(tenantId)) if (s.state === 'STUCK') await d.put('queue', { ...s, state: 'WAITING' }); changed(); }
