import type { CurrencyFormat, Permission } from '@rf/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, forget, recall, remember, renew, setStoreHeader, whenSignedOut } from '@/services/api';
import { onConnection } from '@/services/connection';

export interface Tender { code: string; label: string; kind: 'CASH' | 'CARD' | 'WALLET' | 'BANK' | 'POINTS' | 'CREDIT'; provider: string | null }
export interface Store {
  id: number; code: string; name: string; timezone: string; legalEntityId: number; entityName: string; defaultWarehouseId: number; countryCode: string; currencyCode: string;
  country: { code: string; name: string; currency: CurrencyFormat; taxName: string; pricesIncludeTax: boolean; tenders: Tender[]; phonePrefix: string; taxId: { label: string; example: string }; offlineSales: boolean; showLocalDate: boolean; buyerDetailsAbove: string | null; cashRounding: { increment: string; applies: string } };
}
export interface Me {
  user: { id: number; name: string; email: string; totpEnabled: boolean; hasPin: boolean; mustChangePassword: boolean }; tenant: { id: number; name: string; code: string };
  plan: { code: string; status: string; endsAt: string | null; features: string[] }; permissions: Partial<Record<Permission, 'ALL' | number[]>>; roles: string[]; stores: Store[]; appName: string;
}
interface Session { me: Me; store: Store; /** Null means every store this person may see. */ storeId: number | null; setStoreId: (id: number | null) => void; can: (p: Permission | Permission[], storeId?: number) => boolean; currency: (code: string) => CurrencyFormat; reload: () => Promise<unknown>; signOut: () => Promise<void> }
type State = { status: 'loading' } | { status: 'out'; reload: () => Promise<unknown> } | { status: 'failed'; error: unknown; retry: () => void; reload: () => Promise<unknown> } | ({ status: 'in' } & Session);
const Context = createContext<State>({ status: 'loading' });
export const useAuth = () => use(Context);
export function useSession(): Session { const s = use(Context); if (s.status !== 'in') throw new Error('No session'); return s; }

const KEY = 'rf.store';
export function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient(), [signedIn, setSignedIn] = useState(false), [picked, setPicked] = useState<number | null>(() => Number(localStorage.getItem(KEY)) || null);
  const boot = useQuery({ queryKey: ['boot'], queryFn: async () => {
    // Without a connection, carry on as the person who was signed in here. The server checks them again as soon as it is back.
    const ok = await renew().catch((e) => { if (e instanceof ApiError && e.status === 0 && recall('me')) return true; throw e; });
    if (!ok) forget(); setSignedIn(ok); return ok; }, staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnWindowFocus: false });
  const me = useQuery({ queryKey: ['me'], queryFn: () => remember('me', () => api.get<Me>('/auth/me')), enabled: signedIn, staleTime: 5 * 60_000 });
  useEffect(() => { whenSignedOut(() => { forget(); setSignedIn(false); client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'boot' }); }); }, [client]);
  useEffect(() => onConnection((up) => { if (up) void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'boot' }); }), [client]);
  const setStoreId = useCallback((id: number | null) => { setPicked(id); if (id) localStorage.setItem(KEY, String(id)); else localStorage.removeItem(KEY); }, []);
  const reload = useCallback(async () => { setSignedIn(true); await client.invalidateQueries({ queryKey: ['me'] }); }, [client]);

  const value = useMemo<State>(() => {
    if (boot.error) return { status: 'failed', error: boot.error, retry: () => void boot.refetch(), reload };
    if (boot.isPending) return { status: 'loading' };
    if (!signedIn) return { status: 'out', reload };
    if (me.error && !me.data) return { status: 'failed', error: me.error, retry: () => void me.refetch(), reload };
    if (!me.data) return { status: 'loading' };
    const { stores, permissions } = me.data, storeId = stores.some((s) => s.id === picked) ? picked : stores.length === 1 ? stores[0].id : null, store = stores.find((s) => s.id === storeId) ?? stores.reduce((a, b) => (b.id < a.id ? b : a), stores[0]);
    setStoreHeader(storeId);
    return { status: 'in', me: me.data, store, storeId, setStoreId, reload,
      can: (p, at) => ([] as Permission[]).concat(p).some((x) => { const g = permissions[x]; return g === 'ALL' || (Array.isArray(g) && (at === undefined ? g.length > 0 : g.includes(at))); }),
      currency: (code) => stores.find((s) => s.currencyCode === code)?.country.currency ?? { code, symbol: code, decimals: 2, grouping: 'WESTERN' },
      signOut: async () => { await api.signOut().catch(() => {}); client.clear(); setSignedIn(false); client.setQueryData(['boot'], false); } };
  }, [boot, me, signedIn, picked, setStoreId, reload, client]);
  return <Context value={value}>{children}</Context>;
}
