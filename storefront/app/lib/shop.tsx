import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouteLoaderData } from 'react-router';
import { api } from './api';
import { money } from './format';
import type { Info } from './types';

export const useInfo = () => useRouteLoaderData('root') as { info: Info; origin: string };
export const useMoney = () => { const { info } = useInfo(); return (n: number) => money(info.currency, n); };

export interface BagLine { variantId: number; quantity: number }
interface Saved { cart: string; items: BagLine[]; coupons: string[] }
interface Bag extends Saved { ready: boolean; count: number; added: number; add: (variantId: number, quantity?: number) => void; set: (variantId: number, quantity: number) => void; setCoupons: (c: string[]) => void; clear: () => void }
const Ctx = createContext<Bag>(null!);
export const useBag = () => useContext(Ctx);
const fresh = (): Saved => ({ cart: crypto.randomUUID(), items: [], coupons: [] });
/** The bag lives in this browser and is copied to the shop, so it is still there next time. */
export function BagProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Saved | null>(null), [added, setAdded] = useState(0), dirty = useRef(false);
  useEffect(() => { let s: Saved | null = null; try { s = JSON.parse(localStorage.getItem('bag') ?? 'null'); } catch { /* a damaged bag starts empty */ } setState(s?.cart && Array.isArray(s.items) ? s : fresh()); const other = (e: StorageEvent) => { if (e.key === 'bag' && e.newValue) setState(JSON.parse(e.newValue)); }; addEventListener('storage', other); return () => removeEventListener('storage', other); }, []);
  const change = useCallback((f: (s: Saved) => Saved) => { dirty.current = true; setState((s) => { const next = f(s ?? fresh()); localStorage.setItem('bag', JSON.stringify(next)); return next; }); }, []);
  useEffect(() => { if (!state || !dirty.current) return; const t = setTimeout(() => void api(`/cart/${state.cart}`, 'PUT', { items: state.items, coupons: state.coupons }).catch(() => {}), 800); return () => clearTimeout(t); }, [state]);
  const bag = useMemo<Bag>(() => {
    const s = state ?? { cart: '', items: [], coupons: [] }, put = (variantId: number, q: (had: number) => number) => change((x) => { const had = x.items.find((i) => i.variantId === variantId)?.quantity ?? 0, n = Math.min(99, q(had)); return { ...x, items: n <= 0 ? x.items.filter((i) => i.variantId !== variantId) : had ? x.items.map((i) => (i.variantId === variantId ? { ...i, quantity: n } : i)) : [...x.items, { variantId, quantity: n }] }; });
    return { ...s, ready: !!state, added, count: s.items.reduce((n, i) => n + i.quantity, 0), add: (v, q = 1) => { put(v, (had) => had + q); setAdded((n) => n + 1); }, set: (v, q) => put(v, () => q), setCoupons: (coupons) => change((x) => ({ ...x, coupons })), clear: () => change(() => fresh()) };
  }, [state, added, change]);
  return <Ctx.Provider value={bag}>{children}</Ctx.Provider>;
}
