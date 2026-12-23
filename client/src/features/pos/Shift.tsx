import { D } from '@rf/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSession, type Store } from '@/app/session';
import { Dialog, toast } from '@/components/overlay';
import { Alert, Button, Failed, Form, Input, Segments, Skeleton, TextArea } from '@/components/ui';
import { api } from '@/services/api';
import { count, dateTime, money } from '@/utils/format';

export interface Shift { id: number; userId: number; userName: string; openedAt: string; openingCash: string; terminalId: number; terminalCode: string; mine: boolean }
export function OpenShift({ terminalId, store }: { terminalId: number; store: Store }) {
  const client = useQueryClient();
  return <Form onSubmit={async (v) => { await api.post('/shifts', { terminalId, openingCash: v.openingCash }); await client.invalidateQueries({ queryKey: ['shift'] }); }}>{(busy) => <><Input label={`Cash in the drawer (${store.currencyCode})`} name="openingCash" inputMode="decimal" autoFocus defaultValue="0" onFocus={(e) => e.target.select()} hint="Count it before the first sale" /><Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">Open the till</Button></>}</Form>;
}
interface Report { expectedCash: string | null; report: { sales: { count: number; total?: string }; payments: { tenderCode: string; kind: string; amount: string }[]; refunds: { tenderCode: string; amount: string }[]; movements: { id: number; type: string; amount: string; reason: string }[] } }
const MOVES = [{ value: 'PAY_IN', label: 'Add cash' }, { value: 'PAY_OUT', label: 'Pay out' }, { value: 'BANK_DROP', label: 'To the bank' }] as const;
/** Everything about the open till: cash in and out, the running report, and closing. */
export function ShiftDialog({ shift, store, unsent, onClose }: { shift: Shift; store: Store; /** Offline sales that are not in the report yet. */ unsent: number; onClose: () => void }) {
  const { can } = useSession(), client = useQueryClient(), [tab, setTab] = useState<'summary' | 'cash' | 'close'>('summary'), [move, setMove] = useState<(typeof MOVES)[number]['value']>('PAY_OUT'), [closed, setClosed] = useState<{ expectedCash: string; countedCash: string; variance: string } | null>(null);
  const fmt = store.country.currency, q = useQuery({ queryKey: ['shift-report', shift.id], queryFn: () => api.get<Report>(`/shifts/${shift.id}`), enabled: !closed });
  const done = () => { onClose(); void client.invalidateQueries({ queryKey: ['shift'] }); };
  if (closed) {
    const v = D(closed.variance);
    return <Dialog open size="sm" onClose={done} title="Till closed" footer={<Button variant="primary" onClick={done}>Done</Button>}><dl className="space-y-2.5"><Row k="Expected in the drawer" v={money(closed.expectedCash, fmt)} /><Row k="Counted" v={money(closed.countedCash, fmt)} /></dl><div className="mt-4"><Alert tone={v.isZero() ? 'good' : 'warn'} title={v.isZero() ? 'The drawer matches' : `${money(v.abs(), fmt)} ${v.gt(0) ? 'over' : 'short'}`}>{v.isZero() ? undefined : 'The difference is recorded in the accounts.'}</Alert></div></Dialog>;
  }
  const r = q.data?.report;
  return (
    <Dialog open size="sm" onClose={onClose} title={`Till ${shift.terminalCode}`}>
      <Segments label="Section" value={tab} onChange={setTab} options={[{ value: 'summary', label: 'Summary' }, { value: 'cash', label: 'Cash in and out' }, { value: 'close', label: 'Close' }]} />
      <div className="mt-5">
        {tab === 'summary' && (q.error ? <Failed className="py-4" error={q.error} onRetry={() => void q.refetch()} /> : !r ? <Skeleton className="h-32" /> : <dl className="space-y-2.5">
          <Row k="Opened" v={`${dateTime(shift.openedAt, store.timezone)} by ${shift.userName}`} /><Row k="Sales" v={count(r.sales.count)} />{r.sales.total !== undefined && <Row k="Sales value" v={money(r.sales.total, fmt)} />}
          {r.payments.map((p) => <Row key={p.tenderCode} k={store.country.tenders.find((t) => t.code === p.tenderCode)?.label ?? p.tenderCode} v={money(p.amount, fmt)} />)}{r.movements.map((m) => <Row key={m.id} k={`${MOVES.find((x) => x.value === m.type)?.label ?? m.type}: ${m.reason}`} v={money(m.amount, fmt)} />)}
          {q.data!.expectedCash !== null && <Row strong k="Cash that should be in the drawer" v={money(q.data!.expectedCash, fmt)} />}{!can('shifts.manage', store.id) && <p className="text-xs text-faint">Cash totals show after you count and close.</p>}</dl>)}
        {tab === 'cash' && <><Segments size="sm" label="Direction" value={move} onChange={setMove} options={[...MOVES]} /><Form key={move} className="mt-4" onSubmit={async (v) => { await api.post(`/shifts/${shift.id}/cash`, { type: move, amount: v.amount, reason: v.reason }, crypto.randomUUID()); await client.invalidateQueries({ queryKey: ['shift-report'] }); toast('Cash movement recorded'); setTab('summary'); }}>{(busy) => <><Input label={`Amount (${fmt.code})`} name="amount" inputMode="decimal" autoFocus required /><Input label="Reason" name="reason" required maxLength={200} /><Button type="submit" variant="primary" busy={busy}>Record</Button></>}</Form></>}
        {tab === 'close' && (unsent > 0 ? <Alert tone="warn" title={unsent === 1 ? '1 sale has not been sent' : `${unsent} sales have not been sent`}>Close the till once they are sent, so the cash count is right.</Alert> : <Form onSubmit={async (v) => setClosed(await api.post(`/shifts/${shift.id}/close`, { countedCash: v.countedCash, note: v.note || null }))}>{(busy) => <><Input label={`Cash counted (${fmt.code})`} name="countedCash" inputMode="decimal" autoFocus required hint="Count every note and coin, including the opening float" /><TextArea label="Note" name="note" optional maxLength={500} /><Button type="submit" variant="primary" busy={busy}>Close the till</Button></>}</Form>)}
      </div>
    </Dialog>
  );
}
export const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => <div className={`flex justify-between gap-4 ${strong ? 'border-t border-line pt-2.5 font-semibold' : ''}`}><dt className={strong ? '' : 'text-soft'}>{k}</dt><dd className="num text-right font-semibold">{v}</dd></div>;
