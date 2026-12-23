import { useCallback, useEffect, useState } from 'react';

export interface Discount { type: 'PERCENT' | 'FIXED'; value: string }
export interface Sellable { variantId: number; productId: number; sku: string; barcode: string | null; title: string; name: string | null; unit: string; price: string | null; available: string; trackStock: boolean; categoryName: string }
export interface Category { id: number; name: string; parentId: number | null; productCount: number; path: string }
export interface Line { variantId: number; title: string; name: string | null; sku: string; unit: string; price: string; quantity: string; unitPrice?: string | null; discount?: Discount | null }
export interface CartCustomer { id: number; name: string; phone: string | null; taxExempt?: boolean }
export interface Buyer { name?: string; phone?: string; address?: string; taxRegNo?: string }
export interface Cart { items: Line[]; customer: CartCustomer | null; coupons: string[]; orderDiscount: Discount | null; buyer: Buyer | null; /** Sent with the checkout, so a retry after a lost connection cannot sell twice. */ key: string }
export const emptyCart = (): Cart => ({ items: [], customer: null, coupons: [], orderDiscount: null, buyer: null, key: crypto.randomUUID() });
export const cartRequest = (c: Cart) => ({ items: c.items.map(({ variantId, quantity, unitPrice, discount }) => ({ variantId, quantity, unitPrice, discount })), customerId: c.customer?.id ?? null, coupons: c.coupons, orderDiscount: c.orderDiscount, buyer: c.buyer });

/** The cart survives a reload or a crash. One per till. */
export function useCart(terminalId: number | null) {
  const slot = `rf.cart.${terminalId}`;
  const [cart, set] = useState<Cart>(() => { try { const c = JSON.parse(localStorage.getItem(slot) ?? ''); return c?.key && Array.isArray(c.items) ? c : emptyCart(); } catch { return emptyCart(); } });
  useEffect(() => { localStorage.setItem(slot, JSON.stringify(cart)); }, [slot, cart]);
  const change = useCallback((fn: (c: Cart) => Partial<Cart>) => set((c) => ({ ...c, ...fn(c) })), []);
  return {
    cart, change, replace: set, clear: useCallback(() => set(emptyCart()), []),
    add: useCallback((v: Sellable, qty = 1) => change((c) => {
      const same = c.items.findIndex((i) => i.variantId === v.variantId && i.unitPrice == null && !i.discount);
      return { items: same >= 0 ? c.items.map((i, n) => (n === same ? { ...i, quantity: String(Math.round((Number(i.quantity) + qty) * 1000) / 1000) } : i)) : [...c.items, { variantId: v.variantId, title: v.title, name: v.name, sku: v.sku, unit: v.unit, price: v.price ?? '0', quantity: String(qty) }] };
    }), [change]),
    edit: useCallback((n: number, p: Partial<Line>) => change((c) => ({ items: c.items.map((i, x) => (x === n ? { ...i, ...p } : i)) })), [change]),
    remove: useCallback((n: number) => change((c) => ({ items: c.items.filter((_, x) => x !== n) })), [change]),
  };
}
export type CartApi = ReturnType<typeof useCart>;
