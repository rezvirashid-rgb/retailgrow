import { useQuery } from '@tanstack/react-query';
import { Input, Select } from '@/components/ui';
import { api } from '@/services/api';

export interface Approver { userId: string; pin: string }
export const noApprover: Approver = { userId: '', pin: '' };
/** A supervisor signs for something the person at the till may not do alone. */
export function ApprovalFields({ reasons, perm, storeId, value, onChange }: { reasons: string[]; perm: 'pos.approve' | 'returns.approve'; storeId: number; value: Approver; onChange: (a: Approver) => void }) {
  const list = useQuery({ queryKey: ['approvers', perm, storeId], queryFn: () => api.get<{ id: number; name: string }[]>('/auth/approvers', { perm }), enabled: reasons.length > 0 });
  if (!reasons.length) return null;
  return <fieldset className="rounded-lg border border-warn/50 bg-warn-soft/50 p-4"><legend className="px-1 font-semibold">Supervisor approval</legend><p className="mb-3 text-soft">{reasons.join('. ')}.</p><div className="grid gap-4 sm:grid-cols-2"><Select label="Supervisor" value={value.userId} onChange={(e) => onChange({ ...value, userId: e.target.value })}><option value="">Choose</option>{list.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select><Input label="PIN" type="password" inputMode="numeric" autoComplete="off" value={value.pin} onChange={(e) => onChange({ ...value, pin: e.target.value })} /></div></fieldset>;
}
