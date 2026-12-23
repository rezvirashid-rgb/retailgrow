/** Permission catalogue. The API enforces these; the menu only mirrors them. */
export const PERMISSIONS = {
  'dashboard.view': 'See the dashboard',
  'customers.read': 'View customers', 'customers.write': 'Add and edit customers', 'customers.groups': 'Manage customer groups',
  'followups.manage': 'Work on follow-ups', 'followups.all': 'See everyone’s follow-ups', 'complaints.manage': 'Work on complaints',
  'pos.sell': 'Use the POS', 'pos.discount': 'Give manual discounts', 'pos.price_override': 'Override prices', 'pos.credit_sale': 'Sell on customer credit',
  'pos.approve': 'Approve POS overrides by PIN', 'shifts.manage': 'Review and close any shift',
  'orders.read': 'View orders', 'orders.write': 'Create and process orders', 'sales.read': 'View the sales register',
  'returns.create': 'Create returns', 'returns.approve': 'Approve returns and refunds',
  'catalog.read': 'View products', 'catalog.write': 'Manage products, categories and brands', 'pricing.write': 'Change prices', 'pricing.cost': 'See cost and margin',
  'coupons.write': 'Create discounts and coupons', 'coupons.approve': 'Approve discounts and coupons',
  'stock.read': 'View stock', 'stock.adjust': 'Adjust stock', 'stock.approve': 'Approve adjustments and counts', 'stock.transfer': 'Request and move transfers',
  'stock.transfer_approve': 'Approve transfers', 'stock.count': 'Count stock', 'warehouses.write': 'Manage warehouses',
  'suppliers.read': 'View suppliers', 'suppliers.write': 'Manage suppliers', 'suppliers.bank': 'See supplier bank details',
  'purchases.read': 'View purchasing documents', 'purchases.write': 'Create purchase orders and returns', 'purchases.approve': 'Approve purchase orders', 'purchases.receive': 'Receive goods (GRN)',
  'purchases.invoice': 'Enter and match supplier invoices',
  'campaigns.read': 'View campaigns', 'campaigns.write': 'Create campaigns and templates', 'campaigns.approve': 'Approve and send campaigns', 'loyalty.manage': 'Manage loyalty', 'shop.manage': 'Run the online shop',
  'finance.read': 'View accounts, ledgers and invoices', 'finance.post': 'Post journals and payments', 'finance.close': 'Close and reopen periods',
  'expenses.write': 'Record expenses', 'expenses.approve': 'Approve expenses', 'tax.write': 'Maintain tax rates',
  'employees.read': 'View employees', 'employees.write': 'Manage employees and logins', 'attendance.self': 'Clock in and out', 'roles.write': 'Manage roles and permissions', 'stores.write': 'Manage stores and terminals',
  'reports.view': 'View reports and analytics', 'data.export': 'Export data', 'integrations.manage': 'Manage integrations and API keys', 'settings.write': 'Change settings', 'audit.read': 'View audit logs',
} as const;
export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

const viewers: Permission[] = ['dashboard.view', 'attendance.self', 'catalog.read', 'stock.read', 'customers.read'];
export const DEFAULT_ROLES: { name: string; description: string; permissions: Permission[] }[] = [
  { name: 'Admin', description: 'Full access to this business', permissions: ALL_PERMISSIONS },
  { name: 'Store Manager', description: 'Runs a store: sales, approvals, stock and staff follow-up', permissions: [...viewers, 'customers.write', 'customers.groups', 'followups.manage', 'followups.all', 'complaints.manage',
    'pos.sell', 'pos.discount', 'pos.price_override', 'pos.credit_sale', 'pos.approve', 'shifts.manage', 'orders.read', 'orders.write', 'sales.read', 'returns.create', 'returns.approve', 'pricing.cost', 'coupons.write',
    'stock.adjust', 'stock.approve', 'stock.transfer', 'stock.transfer_approve', 'stock.count', 'suppliers.read', 'purchases.read', 'purchases.write', 'purchases.receive', 'campaigns.read', 'expenses.write', 'employees.read', 'reports.view', 'data.export'] },
  { name: 'Cashier', description: 'Sells at the counter', permissions: ['attendance.self', 'catalog.read', 'stock.read', 'customers.read', 'customers.write', 'pos.sell', 'orders.read', 'returns.create'] },
  { name: 'Inventory Operator', description: 'Receives, moves and counts stock', permissions: [...viewers, 'stock.adjust', 'stock.transfer', 'stock.count', 'purchases.read', 'purchases.receive'] },
  { name: 'Purchase Manager', description: 'Suppliers and procurement', permissions: [...viewers, 'suppliers.read', 'suppliers.write', 'purchases.read', 'purchases.write', 'purchases.approve', 'purchases.receive', 'purchases.invoice', 'pricing.cost', 'reports.view'] },
  { name: 'Accountant', description: 'Books, ledgers, tax and expenses', permissions: [...viewers, 'sales.read', 'orders.read', 'suppliers.read', 'suppliers.bank', 'purchases.read', 'purchases.invoice', 'pricing.cost', 'finance.read', 'finance.post', 'finance.close',
    'expenses.write', 'expenses.approve', 'tax.write', 'reports.view', 'data.export', 'audit.read'] },
  { name: 'Marketing Manager', description: 'Segments, campaigns and loyalty', permissions: [...viewers, 'customers.write', 'customers.groups', 'followups.manage', 'coupons.write', 'campaigns.read', 'campaigns.write', 'campaigns.approve', 'loyalty.manage', 'shop.manage', 'reports.view'] },
];
