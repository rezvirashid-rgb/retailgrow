import type { Permission } from '@rf/shared';
import { LayoutDashboard, ScanBarcode, type LucideIcon } from 'lucide-react';
/** The menu mirrors permissions; the API enforces them. A page is listed only once it exists. */
export interface NavItem { path: string; label: string; icon: LucideIcon; perm: Permission | Permission[]; feature?: string }
export const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Overview', items: [{ path: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard.view' }, { path: '/pos', label: 'Point of sale', icon: ScanBarcode, perm: 'pos.sell' }] },
];
