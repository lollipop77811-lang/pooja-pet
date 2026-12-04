export type SidebarItemId =
  | "dashboard"
  | "billing"
  | "menu"
  | "menu-addons"
  | "menu-availability"
  | "menu-import"
  | "menu-settings"
  | "outlets"
  | "staff"
  | "settings"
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
