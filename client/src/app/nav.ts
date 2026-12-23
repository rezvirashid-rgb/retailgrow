import type { Permission } from '@rf/shared';
import { ClipboardList, LayoutDashboard, Receipt, ScanBarcode, Undo2, Wallet, type LucideIcon } from 'lucide-react';
/** The menu mirrors permissions; the API enforces them. A page is listed only once it exists. */
export interface NavItem { path: string; label: string; icon: LucideIcon; perm: Permission | Permission[]; feature?: string }
export const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Overview', items: [{ path: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard.view' }, { path: '/pos', label: 'Point of sale', icon: ScanBarcode, perm: 'pos.sell' }] },
  { group: 'Sales', items: [{ path: '/sales', label: 'Sales', icon: Receipt, perm: 'sales.read' }, { path: '/orders', label: 'Orders', icon: ClipboardList, perm: 'orders.read' }, { path: '/returns', label: 'Returns', icon: Undo2, perm: ['sales.read', 'returns.create'] }, { path: '/shifts', label: 'Shifts', icon: Wallet, perm: 'shifts.manage' }] },
];
