import { D, formatMoney, type InvoiceDocument } from '@rf/shared';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { dayLabel } from '@/utils/format';

export interface PrintCopy { document: InvoiceDocument; copy: number; label: string | null }
const time = (d: InvoiceDocument) => new Intl.DateTimeFormat('en-GB', { timeZone: d.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(d.issuedAt));
const day = (d: InvoiceDocument) => `${dayLabel(d.businessDate, { day: 'numeric', month: 'short', year: 'numeric' })}${d.localDate ? ` (${d.localDate} BS)` : ''}`;
const named = (d: InvoiceDocument, key: string, fallback: string) => { const l = d.layout.labels[key]; return l?.local ? `${l.en} / ${l.local}` : l?.en ?? fallback; };
const title = (d: InvoiceDocument) => (d.kind === 'INVOICE' ? d.layout.title : d.layout.creditNoteTitle);
const Line = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => <div className={`flex justify-between gap-3 ${strong ? 'border-y border-black py-1 text-[13px] font-bold' : ''}`}><span>{k}</span><span className="num">{v}</span></div>;

/** Where tax is added at the end and has no column of its own, lines show the amount before it. */
const lineTotal = (d: InvoiceDocument, l: InvoiceDocument['lines'][number]) => (d.pricesIncludeTax || d.layout.columns.includes('tax') ? l.total : l.taxable);
/** 80 mm till receipt. */
export function Receipt({ document: d, label }: PrintCopy) {
  const m = (v: string) => formatMoney(v, d.currency, { symbol: false }), t = title(d);
  return (
    <article className="w-[72mm] bg-white p-1 font-sans text-[11px] leading-[1.35] text-black">
      <header className="text-center"><p className="text-[14px] font-bold">{d.seller.name}</p><p>{d.store.name}</p>{d.store.address && <p>{d.store.address}</p>}{d.seller.taxRegNo && <p>{d.seller.taxIdLabel}: {d.seller.taxRegNo}</p>}<p className="mt-2 font-bold">{t.en}</p>{t.local && <p>{t.local}</p>}{label && <p className="mt-1 border border-black font-bold">{label}</p>}</header>
      <div className="my-2 border-t border-dashed border-black pt-1.5"><Line k={named(d, 'invoiceNo', 'Invoice No')} v={d.number} /><Line k={named(d, 'date', 'Date')} v={`${day(d)} ${time(d)}`} />{d.originalNumber && <Line k="Against" v={d.originalNumber} />}{d.cashier && <Line k="Served by" v={d.cashier} />}</div>
      {d.buyer?.name && <div className="mb-2 border-t border-dashed border-black pt-1.5"><p>{named(d, 'buyer', 'Customer')}: {d.buyer.name}</p>{d.buyer.address && <p>{d.buyer.address}</p>}{d.buyer.taxRegNo && <p>{d.seller.taxIdLabel}: {d.buyer.taxRegNo}</p>}</div>}
      <ul className="space-y-1 border-t border-dashed border-black py-1.5">{d.lines.map((l) => <li key={l.sn}><p className="font-semibold">{l.description}</p><div className="num flex justify-between"><span>{Number(l.quantity)} × {m(l.unitPrice)}{Number(l.discount) > 0 && ` − ${m(l.discount)}`}</span><span>{m(lineTotal(d, l))}</span></div></li>)}</ul>
      <div className="space-y-0.5 border-t border-dashed border-black pt-1.5">
        <Line k="Subtotal" v={m(d.subtotal)} />{Number(d.discount) > 0 && <Line k={named(d, 'discount', 'Discount')} v={`− ${m(d.discount)}`} />}
        {d.taxSummary.map((x) => <Line key={`${x.label}${x.rate}`} k={`${d.pricesIncludeTax ? 'Includes ' : ''}${x.label} ${Number(x.rate)}%`} v={m(x.amount)} />)}{Number(d.roundOff) !== 0 && <Line k="Rounding" v={m(d.roundOff)} />}
        <Line strong k={named(d, 'grandTotal', 'Total')} v={formatMoney(d.total, d.currency)} />
        {d.payments.map((p, i) => <Line key={i} k={`${p.label}${p.reference ? ` (${p.reference})` : ''}`} v={m(p.amount)} />)}{Number(d.change) > 0 && <Line k={named(d, 'change', 'Change')} v={m(d.change)} />}{Number(d.credit) > 0 && <Line k="On account" v={m(d.credit)} />}
      </div>
      {d.loyalty && <p className="mt-2 text-center">Points earned {d.loyalty.earned}{d.loyalty.redeemed > 0 && `, used ${d.loyalty.redeemed}`}. Balance {d.loyalty.balance}</p>}
      <footer className="mt-3 text-center"><p>{named(d, 'thanks', 'Thank you')}</p>{d.layout.footer && <p>{d.layout.footer}</p>}</footer>
    </article>
  );
}
type Col = InvoiceDocument['layout']['columns'][number]; type DocLine = InvoiceDocument['lines'][number];
const COLS: Record<Col, [string, (l: DocLine, m: (v: string) => string) => string, boolean]> = { sn: ['#', (l) => String(l.sn), false], description: ['Description', (l) => l.description, false], hsCode: ['HS code', (l) => l.hsCode ?? '', false], unit: ['Unit', (l) => l.unit, false], quantity: ['Qty', (l) => String(Number(l.quantity)), true], unitPrice: ['Unit price', (l, m) => m(l.unitPrice), true], discount: ['Discount', (l, m) => m(l.discount), true], taxable: ['Before tax', (l, m) => m(l.taxable), true], taxRate: ['Tax %', (l) => l.taxRate, true], tax: ['Tax', (l, m) => m(l.tax), true], total: ['Total', (l, m) => m(l.total), true] };
/** Full-page tax invoice, with the columns and local wording each country asks for. */
export function InvoicePage({ document: d, label }: PrintCopy) {
  const m = (v: string) => formatMoney(v, d.currency, { symbol: false }), t = title(d);
  const party = (head: string, lines: (string | null | undefined)[]) => <div><p className="font-bold">{head}</p>{lines.filter(Boolean).map((x) => <p key={x}>{x}</p>)}</div>;
  return (
    <article className="mx-auto w-full max-w-[186mm] bg-white font-sans text-[11.5px] leading-normal text-black">
      <header className="mb-5 flex items-start justify-between gap-6 border-b-2 border-black pb-4"><div><p className="font-display text-xl font-semibold">{d.seller.name}</p><p>{d.store.name}</p></div><div className="text-right"><h1 className="text-lg font-bold">{t.en}</h1>{t.local && <p>{t.local}</p>}{label && <p className="mt-1 inline-block border border-black px-2 font-bold">{label}</p>}</div></header>
      <div className="mb-5 grid grid-cols-3 gap-6">
        {party(named(d, 'seller', 'Seller'), [d.seller.name, d.seller.address, d.seller.phone, d.seller.taxRegNo && `${d.seller.taxIdLabel}: ${d.seller.taxRegNo}`])}
        {party(named(d, 'buyer', 'Buyer'), d.buyer?.name ? [d.buyer.name, d.buyer.address, d.buyer.phone, d.buyer.taxRegNo && `${d.seller.taxIdLabel}: ${d.buyer.taxRegNo}`, d.buyer.certificate && `Exemption: ${d.buyer.certificate}`] : ['Walk-in customer'])}
        <div><p><strong>{named(d, 'invoiceNo', 'Invoice No')}</strong><br />{d.number}</p><p><strong>{named(d, 'date', 'Date')}</strong><br />{day(d)}, {time(d)}</p>{d.originalNumber && <p><strong>Against</strong><br />{d.originalNumber}</p>}{d.reason && <p>{d.reason}</p>}</div>
      </div>
      <table className="w-full border-collapse"><thead><tr className="border-y border-black">{d.layout.columns.map((c) => <th key={c} className={`px-1 py-1.5 align-bottom ${COLS[c][2] ? 'text-right' : 'text-left'}`}>{named(d, c, COLS[c][0])}</th>)}</tr></thead><tbody>{d.lines.map((l) => <tr key={l.sn} className="border-b border-neutral-300">{d.layout.columns.map((c) => <td key={c} className={`px-1 py-1.5 ${COLS[c][2] ? 'num text-right' : ''}`}>{c === 'total' ? m(lineTotal(d, l)) : COLS[c][1](l, m)}</td>)}</tr>)}</tbody></table>
      <div className="mt-4 flex justify-between gap-10">
        <div className="flex-1">{d.amountInWords && <p><strong>In words:</strong> {d.amountInWords}</p>}{d.payments.length > 0 && <p className="mt-2"><strong>{d.kind === 'INVOICE' ? 'Paid by' : 'Refunded by'}:</strong> {d.payments.map((p) => `${p.label} ${m(p.amount)}${p.reference ? ` (${p.reference})` : ''}`).join(', ')}</p>}{d.note && <p className="mt-2">{d.note}</p>}</div>
        <div className="w-[70mm] space-y-1"><Line k="Subtotal" v={m(d.subtotal)} />{Number(d.discount) > 0 && <Line k={named(d, 'discount', 'Discount')} v={`− ${m(d.discount)}`} />}<Line k="Before tax" v={m(d.taxable)} />{d.taxSummary.map((x) => <Line key={`${x.label}${x.rate}`} k={`${x.label} ${Number(x.rate)}% on ${m(x.taxable)}`} v={m(x.amount)} />)}{Number(d.roundOff) !== 0 && <Line k="Rounding" v={m(d.roundOff)} />}<Line strong k={named(d, 'grandTotal', 'Total')} v={formatMoney(d.total, d.currency)} />{D(d.credit).gt(0) && <Line k="Still to pay" v={m(d.credit)} />}</div>
      </div>
      <footer className="mt-16 flex justify-between"><span className="border-t border-black px-6 pt-1">Received by</span><span className="border-t border-black px-6 pt-1">For {d.seller.name}</span></footer>
    </article>
  );
}
export const printCopy = (copy: PrintCopy, size: 'receipt' | 'page') => printNode(size === 'receipt' ? <Receipt {...copy} /> : <InvoicePage {...copy} />, size);
/** Sends something to the printer without leaving the page. */
export function printNode(node: ReactNode, size: 'receipt' | 'page' | 'label') {
  const host = Object.assign(document.createElement('div'), { className: 'print-root' }), style = document.createElement('style'), root = createRoot(host);
  style.textContent = `@page { ${{ receipt: 'size: 80mm auto; margin: 3mm', page: 'size: A4; margin: 12mm', label: 'size: A4; margin: 8mm' }[size]} }`;
  document.head.append(style); document.body.append(host);
  flushSync(() => root.render(<MemoryRouter>{node}</MemoryRouter>));
  const done = () => { removeEventListener('afterprint', done); root.unmount(); host.remove(); style.remove(); };
  addEventListener('afterprint', done); window.print();
}
