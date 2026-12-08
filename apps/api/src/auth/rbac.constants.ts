export const GLOBAL_PERMISSIONS = [
  { code: 'order.create', description: 'Create orders' },
  { code: 'payment.collect', description: 'Collect payments' },
  { code: 'discount.apply', description: 'Apply discounts to orders' },
  { code: 'bill.void', description: 'Void bills' },
  { code: 'kitchen.update', description: 'Update kitchen order status' },
  { code: 'menu.edit', description: 'Create and edit menu items' },
  { code: 'item.toggle', description: 'Toggle menu item availability per outlet' },
  { code: 'stock.view', description: 'View inventory and stock balances' },
  { code: 'stock.manage', description: 'Manage inventory and stock' },
  { code: 'cost.view', description: 'View ingredient and recipe costs' },
  { code: 'report.view', description: 'View sales and operations reports' },
  { code: 'staff.manage', description: 'Manage staff users and role assignments' },
  { code: 'salary.view', description: 'View staff salaries' },
  { code: 'settings.manage', description: 'Manage tenant and billing settings' },
  { code: 'outlet.manage', description: 'Create, archive, and manage all tenant outlets' },
] as const;

export type PermissionCode = (typeof GLOBAL_PERMISSIONS)[number]['code'];

const ALL_PERMISSION_CODES: PermissionCode[] = GLOBAL_PERMISSIONS.map((p) => p.code);

export const SYSTEM_ROLE_PERMISSIONS: Record<string, readonly PermissionCode[]> = {
  Owner: ALL_PERMISSION_CODES,
  Manager: ALL_PERMISSION_CODES.filter(
    (code) => code !== 'salary.view' && code !== 'settings.manage' && code !== 'outlet.manage',
  ),
  Cashier: ['order.create', 'payment.collect', 'item.toggle', 'discount.apply'],
  Waiter: ['order.create'],
  Kitchen: ['kitchen.update', 'item.toggle'],
  Store: ['stock.manage', 'stock.view'],
};
