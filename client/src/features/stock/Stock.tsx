import { D } from '@rf/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, ClipboardPen, History, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/session';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { ImportDialog, itemName } from '@/components/pickers';
import { Facts } from '@/components/record';
import { Alert, Badge, Button, Card, Empty, Form, Input, LinkButton, PageHeader, Select, Skeleton } from '@/components/ui';
import { useCategories, useEntities } from '@/features/catalog/Products';
import { api } from '@/services/api';
import { count, dateTime, money } from '@/utils/format';

export interface Warehouse { id: number; storeId: number; code: string; name: string; address: string | null; transferEligible: boolean; status: string; storeName: string; legalEntityId: number; isStoreDefault: number; skuCount: number; rowVer: string }
export const useWarehouses = () => useQuery({ queryKey: ['warehouses'], queryFn: () => api.get<Warehouse[]>('/stock/warehouses'), staleTime: 60_000 });
interface Row { warehouseId: number; variantId: number; productId: number; title: string; name: string | null; sku: string; categoryName: string; warehouseName: string; currencyCode: string; onHand: string; reserved: string; available: string; damaged: string; inTransit: string; reorderPoint: string | null; bin: string | null; avgCost?: string | null; value?: string | null }
export function StockList() {
  const { can, currency, storeId } = useSession(), cats = useCategories(), houses = useWarehouses(), client = useQueryClient(), [level, setLevel] = useState<Row | null>(null), [importing, setImporting] = useState(false), cost = can('pricing.cost');
  return <><ListPage<Row> title="Stock" path="/stock" csv={can('data.export')} search="Item, SKU or barcode" rowKey={(r) => `${r.warehouseId}-${r.variantId}`} onOpen={setLevel}
    actions={<><LinkButton to="/stock/movements" icon={History}>Movements</LinkButton>{can('stock.adjust') && <><Button icon={Upload} onClick={() => setImporting(true)}>Opening stock</Button><LinkButton variant="primary" icon={ClipboardPen} to="/stock/adjustments/new">Adjust stock</LinkButton></>}</>}
    filters={[{ name: 'low', label: 'Level', all: 'Any level', options: [['true', 'Low or out of stock']] }, { name: 'categoryId', label: 'Category', all: 'All categories', options: cats.options }, { name: 'warehouseId', label: 'Warehouse', all: 'All warehouses', options: (houses.data ?? []).filter((w) => !storeId || w.storeId === storeId).map((w): [string, string] => [String(w.id), w.name]) }]}
    empty={<Empty icon={Boxes} title="No stock yet" action={can('stock.adjust') && <Button variant="primary" onClick={() => setImporting(true)}>Enter opening stock</Button>}>Receive goods from a supplier, or enter what you already have.</Empty>}
    columns={[
      { key: 'title', header: 'Item', sort: 'title', cell: (r) => <><Link to={`/products/${r.productId}`} className="font-semibold hover:underline">{itemName(r)}</Link><span className="num block text-xs text-soft">{r.sku}</span></> }, { key: 'where', header: 'Warehouse', cell: (r) => <>{r.warehouseName}{r.bin && <span className="block text-xs text-soft">Bin {r.bin}</span>}</> },
      { key: 'available', header: 'Available', align: 'right', sort: 'available', cell: (r) => { const n = D(r.available), low = r.reorderPoint !== null && n.lte(r.reorderPoint); return n.lte(0) ? <Badge tone="bad" dot>{n.isZero() ? 'Out of stock' : count(n)}</Badge> : low ? <Badge tone="warn" dot>{count(n)}, low</Badge> : <span className="font-semibold">{count(n)}</span>; } },
      { key: 'reserved', header: 'Reserved', align: 'right', cell: (r) => count(r.reserved) }, { key: 'transit', header: 'On the way', align: 'right', cell: (r) => count(r.inTransit) }, { key: 'damaged', header: 'Damaged', align: 'right', cell: (r) => count(r.damaged) }, { key: 'reorder', header: 'Reorder at', align: 'right', cell: (r) => (r.reorderPoint ? count(r.reorderPoint) : '–') },
      ...(cost ? [{ key: 'value', header: 'Value at cost', align: 'right' as const, sort: 'value', cell: (r: Row) => (r.value ? money(r.value, currency(r.currencyCode)) : '–') }] : [])]} />
    {level && <LevelDialog r={level} onClose={() => setLevel(null)} />}{importing && <OpeningImport onClose={() => setImporting(false)} onDone={() => { setImporting(false); void client.invalidateQueries({ queryKey: ['stock'] }); }} />}</>;
}
function LevelDialog({ r, onClose }: { r: Row; onClose: () => void }) {
  const { can, currency } = useSession(), client = useQueryClient();
  return <Dialog open size="sm" title={itemName(r)} onClose={onClose}><p className="mb-4 text-soft">{r.warehouseName}</p><Facts items={[['On hand', count(r.onHand)], ['Reserved for orders', count(r.reserved)], ['Available to sell', count(r.available), true], ['On the way here', count(r.inTransit)], ['Damaged', count(r.damaged)], r.avgCost && ['Average cost', money(r.avgCost, currency(r.currencyCode))]]} />
    <Link to={`/stock/movements?variantId=${r.variantId}&warehouseId=${r.warehouseId}`} className="mt-4 inline-block font-semibold text-brand-text hover:underline">See every movement</Link>
    {can('stock.adjust') && <Form className="mt-5 border-t border-line pt-5" onSubmit={async (v) => { await api.put('/stock/levels', { warehouseId: r.warehouseId, variantId: r.variantId, reorderPoint: v.reorderPoint.trim() || null, bin: v.bin.trim() || null }); void client.invalidateQueries({ queryKey: ['stock'] }); toast('Saved'); onClose(); }}>{(busy) => <><div className="grid grid-cols-2 gap-4"><Input label="Reorder at" name="reorderPoint" inputMode="decimal" optional defaultValue={r.reorderPoint ? Number(r.reorderPoint) : ''} /><Input label="Bin" name="bin" optional maxLength={40} defaultValue={r.bin ?? ''} /></div><Button type="submit" busy={busy} className="w-full">Save</Button></>}</Form>}</Dialog>;
}
function OpeningImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const houses = useWarehouses(), [w, setW] = useState('');
  return <ImportDialog title="Enter opening stock" ready={!!w} columns="sku,quantity,unitCost" example="NK-001-1,40,442" onClose={onClose} onDone={onDone} describe={(r) => `${count(r.lines)} items`} send={(csv, dryRun) => api.post('/stock/opening/import', { csv, dryRun, warehouseId: Number(w) })}><Select label="Warehouse" value={w} onChange={(e) => setW(e.target.value)}><option value="">Choose</option>{houses.data?.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select></ImportDialog>;
}
const REASON: Record<string, string> = { SALE: 'Sale', RETURN: 'Customer return', GRN: 'Goods received', PURCHASE_RETURN: 'Returned to supplier', RESERVE: 'Reserved for an order', RELEASE: 'Order released', TRANSFER_OUT: 'Sent to another warehouse', TRANSFER_IN: 'Received from another warehouse', ADJUSTMENT: 'Adjustment', DAMAGE: 'Damaged', SCRAP: 'Thrown away', OPENING: 'Opening stock', COUNT: 'Stock count' }, BUCKET: Record<string, string> = { ONHAND: 'On hand', RESERVED: 'Reserved', DAMAGED: 'Damaged', INTRANSIT: 'On the way' };
const SOURCE: Record<string, (id: number) => string> = { Sale: (i) => `/sales/${i}`, Order: (i) => `/orders/${i}`, Return: (i) => `/returns/${i}`, StockAdjustment: (i) => `/stock/adjustments/${i}`, StockTransfer: (i) => `/stock/transfers/${i}`, StockCount: (i) => `/stock/counts/${i}`, Grn: (i) => `/goods-receipts/${i}`, PurchaseReturn: (i) => `/purchase-returns/${i}` };
interface Move { id: number; at: string; sku: string; title: string; name: string | null; warehouseName: string; bucket: string; quantity: string; balanceAfter: string; reason: string; sourceType: string; sourceId: number; note: string | null; actorName: string | null }
export const Movements = () => <ListPage<Move> title="Stock movements" path="/stock/movements" csv search="Item or SKU" pass={['variantId', 'warehouseId']} note="Every change to stock, in order. This ledger cannot be edited." filters={[{ name: 'from', label: 'From', day: true }, { name: 'to', label: 'To', day: true }]}
  empty={<Empty icon={History} title="Nothing has moved yet" />} columns={[{ key: 'at', header: 'When', sort: 'at', cell: (r) => <span className="whitespace-nowrap">{dateTime(r.at)}</span> }, { key: 'item', header: 'Item', cell: (r) => <><span className="font-semibold">{itemName(r)}</span><span className="num block text-xs text-soft">{r.sku}</span></> }, { key: 'where', header: 'Warehouse', cell: (r) => r.warehouseName }, { key: 'why', header: 'Reason', cell: (r) => { const to = SOURCE[r.sourceType]?.(r.sourceId), t = REASON[r.reason] ?? r.reason.toLowerCase().replaceAll('_', ' '); return <>{to ? <Link to={to} className="font-semibold hover:underline">{t}</Link> : t}<span className="block text-xs text-soft">{[BUCKET[r.bucket], r.actorName, r.note].filter(Boolean).join(', ')}</span></>; } }, { key: 'qty', header: 'Change', align: 'right', cell: (r) => <span className="font-semibold">{Number(r.quantity) > 0 ? '+' : '−'}{count(Math.abs(Number(r.quantity)))}</span> }, { key: 'after', header: 'Balance', align: 'right', cell: (r) => count(r.balanceAfter) }]} />;

interface Check { ok: boolean; drift: { title?: string; sku?: string; warehouseName?: string }[]; books: { legalEntityId: number; stockValue: string; ledgerValue: string; difference: string }[] }
/** Proves that balances, the movement ledger and the accounts agree. */
export function StockCheck() {
  const { currency } = useSession(), entities = useEntities(), q = useQuery({ queryKey: ['stock', 'reconcile'], queryFn: () => api.get<Check>('/stock/reconcile') });
  return <><PageHeader title="Stock check" actions={<Button busy={q.isFetching} onClick={() => void q.refetch()}>Check again</Button>}>Compares balances with the movement ledger, and stock value with the accounts.</PageHeader>
    {q.error ? <Alert tone="bad">{q.error.message}</Alert> : !q.data ? <Skeleton className="h-48 rounded-xl" /> : <div className="space-y-4">{q.data.ok ? <Alert tone="good" title="Everything agrees">No differences were found.</Alert> : <Alert tone="bad" title="There are differences">{q.data.drift.length} balances do not match their movements. Contact support before changing any stock.</Alert>}
      <div className="grid gap-4 lg:grid-cols-3">{q.data.books.map((b) => { const e = entities.data?.find((x) => x.id === b.legalEntityId), f = currency(e?.currencyCode ?? 'USD'); return <Card key={b.legalEntityId} title={e?.name ?? ''}><Facts items={[['Stock at average cost', money(b.stockValue, f)], ['Inventory in the accounts', money(b.ledgerValue, f)], ['Difference', money(b.difference, f), true]]} /></Card>; })}</div></div>}</>;
}
