import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Select } from '@/components/ui';
import { api, remember } from '@/services/api';

export interface Terminal { id: number; code: string; name: string; status: string }
const read = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem('rf.tills') ?? '{}'); } catch { return {}; } };
/** Which till this device is, remembered per store. */
export function useTill(storeId: number | undefined) {
  const [tills, setTills] = useState(read), query = useQuery({ queryKey: ['terminals', storeId], queryFn: () => remember(`terminals.${storeId}`, () => api.get<Terminal[]>('/terminals', { storeId })), enabled: !!storeId }), usable = query.data?.filter((t) => t.status === 'ACTIVE');
  const till = usable?.find((t) => t.id === tills[storeId!]) ?? (usable?.length === 1 ? usable[0] : undefined);
  const pick = (id: number | null) => { const { [storeId!]: _, ...rest } = read(), next = id ? { ...rest, [storeId!]: id } : rest; localStorage.setItem('rf.tills', JSON.stringify(next)); setTills(next); };
  return { query, usable, till, pick };
}
/** Cash goes in or out of a drawer, so it needs a till with an open shift. */
export const TillField = ({ till: t }: { till: ReturnType<typeof useTill> }) => ((t.usable?.length ?? 0) > 1 ? <Select label="Cash drawer" value={t.till?.id ?? ''} onChange={(e) => t.pick(Number(e.target.value) || null)}><option value="">Choose a till</option>{t.usable!.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select> : null);
