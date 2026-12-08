export const INVENTORY_PERMISSIONS = [
  { code: 'stock.view', description: 'View inventory and stock balances' },
  { code: 'stock.manage', description: 'Manage inventory and stock' },
  { code: 'cost.view', description: 'View ingredient and recipe costs' },
] as const;

export const INVENTORY_ROLE_PERMISSIONS = {
  Owner: ['stock.view', 'stock.manage', 'cost.view'],
  Manager: ['stock.view', 'stock.manage', 'cost.view'],
  Store: ['stock.view', 'stock.manage'],
} as const;
