import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/app/session';
import { toast } from '@/components/overlay';
import { api } from '@/services/api';

/** Clock in and out, shared by the account menu and the attendance page. */
export function useClock() {
  const client = useQueryClient(), { can } = useSession(), q = useQuery({ queryKey: ['attendance', 'me'], queryFn: () => api.get<{ employeeId: number | null; open: { clockIn: string } | null }>('/attendance/me'), enabled: can('attendance.self'), staleTime: 60_000 }), on = !!q.data?.open;
  return { ready: !!q.data?.employeeId, on, since: q.data?.open?.clockIn, toggle: async () => { try { await api.post('/attendance/clock', { direction: on ? 'out' : 'in' }); toast(on ? 'Clocked out' : 'Clocked in'); } catch (e) { toast(e instanceof Error ? e.message : 'Something went wrong', true); } finally { void client.invalidateQueries({ queryKey: ['attendance'] }); } } };
}
