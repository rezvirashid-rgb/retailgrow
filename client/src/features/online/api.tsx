import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { Empty, Picker, PageHeader } from '@/components/ui';
import { Load } from '@/components/record';
import { api } from '@/services/api';
import { Globe } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

export interface ShopRow { id: number; name: string; slug: string; status: 'OPEN' | 'CLOSED'; entityName: string; countryCode: string; currencyCode: string; storeName: string; url: string }
export interface Company { id: number; name: string; countryCode: string; currencyCode: string; shopId: number | null }
export interface Overview { shops: ShopRow[]; companies: Company[]; scenes: { code: string; name: string; hint: string }[] }
export const useShops = () => useQuery({ queryKey: ['online', 'shops'], queryFn: () => api.get<Overview>('/online/shops') });
/** Pages about one shop keep the chosen one in the address. */
export function PerShop({ title, note, actions, children }: { title: string; note?: ReactNode; actions?: (shop: ShopRow) => ReactNode; children: (shop: ShopRow, all: Overview) => ReactNode }) {
  const q = useShops(), [params, setParams] = useSearchParams();
  return <Load query={q}>{(all) => {
    const shop = all.shops.find((s) => String(s.id) === params.get('shop')) ?? all.shops[0];
    return <><PageHeader title={title} actions={shop && <>{all.shops.length > 1 && <Picker label="Online shop" value={shop.id} onChange={(e) => setParams({ shop: e.target.value }, { replace: true })}>{all.shops.map((s) => <option key={s.id} value={s.id}>{s.entityName}</option>)}</Picker>}{actions?.(shop)}</>}>{note}</PageHeader>
      {shop ? <div key={shop.id}>{children(shop, all)}</div> : <div className="card"><Empty icon={Globe} title="No online shop yet">Start one on the Online shop page.</Empty></div>}</>;
  }}</Load>;
}
export const Check = ({ label, hint, ...p }: { label: string; hint?: string } & ComponentProps<'input'>) => <label className="flex items-start gap-2.5"><input type="checkbox" {...p} className="mt-0.5 size-4.5 accent-[var(--brand)]" /><span><span className="font-semibold">{label}</span>{hint && <span className="block text-xs text-faint">{hint}</span>}</span></label>;
