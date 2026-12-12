export type SidebarItemId =
  | "dashboard"
  | "reports"
  | "billing"
  | "menu"
  | "menu-addons"
  | "menu-availability"
  | "menu-import"
  | "menu-settings"
  | "inventory-stock"
  | "inventory-ingredients"
  | "inventory-purchases"
  | "inventory-wastage"
  | "inventory-adjustments"
  | "inventory-counts"
  | "inventory-recipes"
  | "outlets"
  | "staff"
  | "attendance-today"
  | "attendance-month"
  | "attendance-roster"
  | "payroll-structures"
  | "payroll-advances"
  | "payroll-sheets"
  | "settings-staff"
  | "settings-subscription"
  | "settings"
  | "sync"
  | "audit-log";

export interface SidebarItem {
  id: SidebarItemId;
  label: string;
  href: string;
  requiredAnyPermissions: readonly string[];
}

export const SIDEBAR_ITEMS: readonly SidebarItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    href: "/app",
    requiredAnyPermissions: [],
  },
  {
    id: "reports",
    label: "Reports",
    href: "/app/reports",
    requiredAnyPermissions: ["report.view"],
  },
  {
    id: "billing",
    label: "Billing",
    href: "/app/billing",
    requiredAnyPermissions: ["report.view"],
  },
  {
    id: "menu",
    label: "Menu",
    href: "/app/menu",
    requiredAnyPermissions: ["menu.edit", "order.create", "item.toggle"],
  },
  {
    id: "menu-addons",
    label: "Add-ons",
    href: "/app/menu/addons",
    requiredAnyPermissions: ["menu.edit"],
  },
  {
    id: "menu-availability",
    label: "Stock & availability",
    href: "/app/menu/availability",
    requiredAnyPermissions: ["menu.edit", "item.toggle"],
  },
  {
    id: "menu-import",
    label: "Import & export",
    href: "/app/menu/import",
    requiredAnyPermissions: ["menu.edit"],
  },
  {
    id: "menu-settings",
    label: "Menu settings",
    href: "/app/menu/settings",
    requiredAnyPermissions: ["menu.edit"],
  },
  {
    id: "inventory-stock",
    label: "Stock",
    href: "/app/inventory/stock",
    requiredAnyPermissions: ["stock.view", "stock.manage"],
  },
  {
    id: "inventory-ingredients",
    label: "Ingredients",
    href: "/app/inventory/ingredients",
    requiredAnyPermissions: ["stock.view", "stock.manage"],
  },
  {
    id: "inventory-purchases",
    label: "Purchases",
    href: "/app/inventory/purchases",
    requiredAnyPermissions: ["stock.view", "stock.manage"],
  },
  {
    id: "inventory-wastage",
    label: "Wastage",
    href: "/app/inventory/wastage",
    requiredAnyPermissions: ["stock.view", "stock.manage"],
  },
  {
    id: "inventory-adjustments",
    label: "Adjustments",
    href: "/app/inventory/adjustments",
    requiredAnyPermissions: ["stock.manage"],
  },
  {
    id: "inventory-counts",
    label: "Stock counts",
    href: "/app/inventory/counts",
    requiredAnyPermissions: ["stock.view", "stock.manage"],
  },
  {
    id: "inventory-recipes",
    label: "Recipes",
    href: "/app/inventory/recipes",
    requiredAnyPermissions: ["menu.edit", "stock.manage"],
  },
  {
    id: "outlets",
    label: "Outlets",
    href: "/app/outlets",
    requiredAnyPermissions: ["outlet.manage", "staff.manage"],
  },
  {
    id: "staff",
    label: "Staff",
    href: "/app/staff",
    requiredAnyPermissions: ["staff.manage"],
  },
  {
    id: "attendance-today",
    label: "Attendance today",
    href: "/app/attendance/today",
    requiredAnyPermissions: ["staff.manage"],
  },
  {
    id: "attendance-month",
    label: "Monthly attendance",
    href: "/app/attendance/month",
    requiredAnyPermissions: ["staff.manage"],
  },
  {
    id: "attendance-roster",
    label: "Shift roster",
    href: "/app/attendance/roster",
    requiredAnyPermissions: ["staff.manage"],
  },
  {
    id: "payroll-structures",
    label: "Salary structures",
    href: "/app/payroll/structures",
    requiredAnyPermissions: ["salary.view"],
  },
  {
    id: "payroll-advances",
    label: "Salary advances",
    href: "/app/payroll/advances",
    requiredAnyPermissions: ["salary.view"],
  },
  {
    id: "payroll-sheets",
    label: "Salary sheets",
    href: "/app/payroll/sheets",
    requiredAnyPermissions: ["salary.view"],
  },
  {
    id: "settings-staff",
    label: "Staff settings",
    href: "/app/settings/staff",
    requiredAnyPermissions: ["staff.manage"],
  },
  {
    id: "settings-subscription",
    label: "Subscription",
    href: "/app/settings/subscription",
    requiredAnyPermissions: ["settings.manage"],
  },
  {
    id: "sync",
    label: "Offline sync & devices",
    href: "/app/sync",
    requiredAnyPermissions: ["report.view", "settings.manage"],
  },
  {
    id: "settings",
    label: "Settings",
    href: "/app/settings",
    requiredAnyPermissions: ["settings.manage"],
  },
  {
    id: "audit-log",
    label: "Audit log",
    href: "/app/audit-logs",
    requiredAnyPermissions: ["settings.manage"],
  },
] as const;

export function hasAnyPermission(
  userPermissions: readonly string[],
  requiredAnyPermissions: readonly string[]
): boolean {
  if (requiredAnyPermissions.length === 0) {
    return true;
  }
  const permissionSet = new Set(userPermissions);
  return requiredAnyPermissions.some((perm) => permissionSet.has(perm));
}

export function getVisibleNavItems(
  userPermissions: readonly string[]
): SidebarItem[] {
  return SIDEBAR_ITEMS.filter((item) =>
    hasAnyPermission(userPermissions, item.requiredAnyPermissions)
  );
}

/**
 * Extension slots for the /app Home alerts panel.
 * Group 5 (Inventory) will register low-stock alert providers here.
 */
export interface HomeAlertSlotConfig {
  id: string;
  title: string;
  href: string;
  requiredAnyPermissions: readonly string[];
  placeholderMessage: string;
}

export const HOME_ALERT_SLOTS: readonly HomeAlertSlotConfig[] = [
  {
    id: "low-stock",
    title: "Inventory alerts",
    href: "/app/inventory/stock",
    requiredAnyPermissions: ["stock.view", "stock.manage", "report.view"],
    placeholderMessage: "No low-stock or failed stock events.",
  },
] as const;
