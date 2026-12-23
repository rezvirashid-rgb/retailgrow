import type { CurrencyFormat } from '@rf/shared';
import { Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useSession } from '@/app/session';
import { printNode } from '@/components/invoice';
import { ItemLines, itemName, newLine, type Item, type ItemLine } from '@/components/pickers';
import { Button, Card, PageHeader, Select } from '@/components/ui';
import { api } from '@/services/api';
import { Barcode } from '@/utils/barcode';
import { count, money } from '@/utils/format';
import { usePriceLists } from './Product';

const SIZES = { '3x8': { name: 'A4 sheet, 24 labels (64 × 34 mm)', cols: 3, h: '33.9mm' }, '4x10': { name: 'A4 sheet, 40 labels (48 × 27 mm)', cols: 4, h: '27mm' }, '5x13': { name: 'A4 sheet, 65 labels (38 × 21 mm)', cols: 5, h: '21mm' } };
const FIELDS = [{ key: 'copies', label: 'Labels', start: () => '1' }];
function Label({ l, h, shop, fmt }: { l: ItemLine; h: string; shop: string; fmt: CurrencyFormat }) { return <div style={{ height: h }} className="flex flex-col items-center justify-center overflow-hidden px-2 text-center text-[9px] leading-tight break-inside-avoid text-black"><span className="text-[7px]">{shop}</span><span className="line-clamp-2 font-bold">{l.title}</span><Barcode text={String(l.code)} className="my-0.5 h-[8mm] w-[88%] min-h-0" /><span className="text-[7px]">{l.code}</span>{l.price && <span className="text-[12px] font-bold">{money(String(l.price), fmt)}</span>}</div>; }
export function Labels() {
  const { me, store, currency } = useSession(), lists = usePriceLists(), [params] = useSearchParams(), [lines, setLines] = useState<ItemLine[]>([]), [size, setSize] = useState<keyof typeof SIZES>('3x8'), [listId, setListId] = useState(''), want = params.get('items');
  const list = lists.data?.find((l) => String(l.id) === listId) ?? lists.data?.find((l) => l.isDefault && l.legalEntityId === store?.legalEntityId) ?? lists.data?.[0], fmt = currency(list?.currencyCode ?? 'USD'), s = SIZES[size], ids = lines.map((l) => l.variantId).join(',');
  useEffect(() => { if (!want) return; const ask = want.split(',').map(Number); void Promise.all(ask.map((id) => api.list<Item>('/variants', { ids: id }))).then((r) => setLines(r.flatMap((x) => x.data).map((i) => newLine(i, FIELDS)))); }, [want]);
  useEffect(() => { if (!list || !ids) return; let on = true; void api.list<Item>('/variants', { ids, priceListId: list.id, limit: 100 }).then((r) => { if (on) setLines((old) => old.map((l) => { const i = r.data.find((x) => x.id === l.variantId); return i ? { ...l, title: itemName(i), code: i.barcode || i.sku, price: i.price } : l; })); }); return () => { on = false; }; }, [ids, list?.id]); // eslint-disable-line
  const all = lines.filter((l) => l.code).flatMap((l) => Array.from({ length: Math.min(500, Math.max(0, Math.floor(Number(l.copies)) || 0)) }, () => l)), sheet = (some: ItemLine[]) => <div style={{ display: 'grid', gridTemplateColumns: `repeat(${s.cols}, 1fr)` }}>{some.map((l, i) => <Label key={i} l={l} h={s.h} shop={me.tenant.name} fmt={fmt} />)}</div>;
  return <><PageHeader title="Barcode labels" actions={<Button variant="primary" icon={Printer} disabled={!all.length} onClick={() => printNode(sheet(all), 'label')}>Print {all.length ? count(all.length) : ''} labels</Button>}>The barcode is the item’s own, or its SKU when it has none.</PageHeader>
    <div className="grid items-start gap-4 lg:grid-cols-5"><Card className="lg:col-span-3" title="Items"><ItemLines lines={lines} onChange={setLines} fields={FIELDS} /></Card>
      <div className="space-y-4 lg:col-span-2"><Card title="Paper"><div className="space-y-4"><Select label="Label size" value={size} onChange={(e) => setSize(e.target.value as keyof typeof SIZES)}>{Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</Select><Select label="Price from" value={list?.id ?? ''} onChange={(e) => setListId(e.target.value)}>{lists.data?.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.currencyCode})</option>)}</Select><p className="text-soft">In the print window, choose A4 and set the scale to 100%.</p></div></Card>
        {all.length > 0 && <Card title="Preview"><div className="rounded-lg border border-line bg-white p-2">{sheet(all.slice(0, s.cols * 2))}</div></Card>}</div></div></>;
}
