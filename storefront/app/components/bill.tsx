import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useInfo, useMoney } from '../lib/shop';
import type { BagLine } from '../lib/shop';
import type { Quote } from '../lib/types';

export interface Ask { items: BagLine[]; coupons: string[]; fulfilment?: 'DELIVERY' | 'PICKUP'; storeId?: number | null; address?: Record<string, string> | null }
/** The shop prices the bag; the page never works out money itself. */
export function useQuote(ask: Ask | null) {
  const [quote, setQuote] = useState<Quote | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [again, setAgain] = useState(0), key = ask ? JSON.stringify(ask) : '';
  useEffect(() => { if (!ask) return; let live = true; setBusy(true); const t = setTimeout(() => api<Quote>('/quote', 'POST', ask).then((q) => { if (live) { setQuote(q); setError(''); setBusy(false); } }).catch((e) => { if (live) { setError(e.message); setBusy(false); } }), quote ? 400 : 0); return () => { live = false; clearTimeout(t); }; }, [key, again]);
  return { quote, error, busy, refresh: () => setAgain((n) => n + 1) };
}
export function Totals({ quote, chosen }: { quote: Quote; /** Delivery or pickup has been chosen, so the total is final. */ chosen?: boolean }) {
  const m = useMoney(), { info } = useInfo(), row = 'flex justify-between gap-4';
  return <dl className="space-y-1.5 tabular-nums">
    <div className={row}><dt>Goods</dt><dd>{m(quote.subtotal)}</dd></div>
    {quote.discount > 0 && quote.offers.map((o) => <div key={o.name} className={`${row} text-good`}><dt>{o.code ?? o.name}</dt><dd>-{m(o.amount)}</dd></div>)}
    {chosen && quote.delivery && <div className={row}><dt>Delivery to {quote.delivery.zone}</dt><dd>{quote.delivery.price ? m(quote.delivery.price) : 'Free'}</dd></div>}
    {!info.pricesIncludeTax && <div className={row}><dt>{info.taxName}</dt><dd>{m(quote.tax)}</dd></div>}
    <div className={`${row} border-t border-line pt-2 text-lg font-bold`}><dt>{chosen ? 'Total' : 'Total before delivery'}</dt><dd>{m(quote.total)}</dd></div>
    {info.pricesIncludeTax && quote.tax > 0 && <div className={`${row} text-sm text-faint`}><dt>Includes {info.taxName}</dt><dd>{m(quote.tax)}</dd></div>}
  </dl>;
}
