import type { CurrencyFormat, InvoiceDocument } from '@rf/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/data-table';
import { printCopy } from '@/components/invoice';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { Back, Facts, Load, Timeline, type Step } from '@/components/record';
import { Alert, Button, Card, Empty, Form, PageHeader, sentence, Status, TextArea } from '@/components/ui';
import { TillField, useTill } from '@/features/pos/till';
import { api } from '@/services/api';
import { count, dateTime, money } from '@/utils/format';
import { useTenders } from './Sales';

interface Row { id: number; requestNo: string; number: string | null; status: string; reason: string; total: string; currencyCode: string; createdAt: string; createdByName: string | null; storeId: number; storeName: string; saleId: number; saleNumber: string; customerName: string | null }
export function ReturnsList() {
  const { currency, me } = useSession();
  return <ListPage<Row> title="Returns" path="/returns" csv search="Return, invoice or customer" open={(r) => `/returns/${r.id}`} note="To start a return, open the sale it came from."
    filters={[{ name: 'status', label: 'Status', all: 'Any status', options: [['PENDING', 'Waiting for approval'], ['COMPLETED', 'Completed'], ['REJECTED', 'Rejected']] }, { name: 'from', label: 'From', day: true }, { name: 'to', label: 'To', day: true }]}
    empty={<Empty icon={Undo2} title="No returns yet" />}
    columns={[
      { key: 'no', header: 'Return', cell: (r) => <><Link to={`/returns/${r.id}`} className="num font-semibold hover:underline">{r.number ?? r.requestNo}</Link><span className="num block text-xs text-soft">from {r.saleNumber}</span></> },
      { key: 'at', header: 'Date', sort: 'createdAt', cell: (r) => <span className="whitespace-nowrap">{dateTime(r.createdAt, me.stores.find((s) => s.id === r.storeId)?.timezone)}</span> },
      { key: 'customer', header: 'Customer', cell: (r) => r.customerName ?? <span className="text-faint">Walk-in</span> }, { key: 'store', header: 'Store', cell: (r) => r.storeName },
      { key: 'reason', header: 'Reason', cell: (r) => <span className="line-clamp-2 max-w-72">{r.reason}</span> }, { key: 'status', header: 'Status', sort: 'status', cell: (r) => <Status value={r.status} /> },
      { key: 'total', header: 'Refund', align: 'right', sort: 'total', cell: (r) => <span className="font-semibold">{money(r.total, currency(r.currencyCode))}</span> }]} />;
}
interface Detail extends Row { currency: CurrencyFormat; taxable: string; tax: string; lines: { id: number; title: string; variantName: string | null; sku: string; quantity: string; condition: string; total: string }[]; refunds: { id: number; tenderCode: string; amount: string; status: string; reference: string | null }[]; history: Step[]; document: InvoiceDocument | null }
export function ReturnDetail() {
  const { id } = useParams(), { can, me } = useSession(), tenders = useTenders(), client = useQueryClient(), [deciding, setDeciding] = useState<boolean | null>(null), q = useQuery({ queryKey: ['returns', 'one', id], queryFn: () => api.get<Detail>(`/returns/${id}`) }), till = useTill(q.data?.storeId);
  return (
    <><Back to="/returns">Returns</Back><Load query={q}>{(r) => { const zone = me.stores.find((s) => s.id === r.storeId)?.timezone, show = (v: string) => money(v, r.currency); return <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3"><span className="num">{r.number ?? r.requestNo}</span><Status value={r.status} /></span>} actions={<>{r.document && <Button icon={Printer} onClick={() => printCopy({ document: r.document!, copy: 0, label: null }, 'page')}>Credit note</Button>}{r.status === 'PENDING' && can('returns.approve', r.storeId) && <><Button onClick={() => setDeciding(false)}>Reject</Button><Button variant="primary" onClick={() => setDeciding(true)}>Approve</Button></>}</>}>{dateTime(r.createdAt, zone)} by {r.createdByName}, from <Link to={`/sales/${r.saleId}`} className="num font-semibold text-brand-text hover:underline">{r.saleNumber}</Link></PageHeader>
      {r.status === 'PENDING' && <div className="mb-4"><Alert tone="warn">This return is waiting for approval. No stock or money has moved yet.</Alert></div>}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Items" flush><DataTable label="Items" rows={r.lines} rowKey={(l) => l.id} columns={[{ key: 'item', header: 'Item', cell: (l) => <><span className="font-semibold">{l.title}</span><span className="block text-xs text-soft">{[l.variantName, l.sku].filter(Boolean).join(', ')}</span></> }, { key: 'condition', header: 'Condition', cell: (l) => ({ RESTOCK: 'Back on the shelf', DAMAGED: 'Damaged', SCRAP: 'Thrown away' }[l.condition] ?? sentence(l.condition)) }, { key: 'qty', header: 'Qty', align: 'right', cell: (l) => count(l.quantity) }, { key: 'total', header: 'Refund', align: 'right', cell: (l) => <span className="font-semibold">{show(l.total)}</span> }]} /></Card>
        <div className="space-y-4"><Card title="Refund"><Facts items={[...r.refunds.map((f): [string, string] => [`${tenders.label(f.tenderCode)}${f.status === 'COMPLETED' ? '' : `, ${sentence(f.status).toLowerCase()}`}`, show(f.amount)]), ['Total', show(r.total), true]]} /><p className="mt-4 border-t border-line pt-3"><span className="text-soft">Reason: </span>{r.reason}</p></Card>{r.history.length > 0 && <Card title="History"><Timeline steps={r.history} timezone={zone} /></Card>}</div>
      </div>
      {deciding !== null && <Dialog open size="sm" title={deciding ? 'Approve this return' : 'Reject this return'} onClose={() => setDeciding(null)}><Form onSubmit={async (v) => { await api.post(`/returns/${r.id}/decision`, { approve: deciding, note: v.note || null, terminalId: deciding ? till.till?.id ?? null : null }); for (const k of ['returns', 'sales', 'dashboard', 'stock']) void client.invalidateQueries({ queryKey: [k] }); setDeciding(null); toast(deciding ? 'Return completed' : 'Return rejected'); }}>{(busy) => <><p>{deciding ? `${show(r.total)} will be refunded and the items booked back in.` : 'Nothing will be refunded and the items stay sold.'}</p>{deciding && <TillField till={till} />}<TextArea label="Note" name="note" optional={deciding} maxLength={300} /><Button type="submit" variant={deciding ? 'primary' : 'danger'} busy={busy} className="w-full">{deciding ? 'Approve and refund' : 'Reject return'}</Button></>}</Form></Dialog>}
    </>; }}</Load></>
  );
}
