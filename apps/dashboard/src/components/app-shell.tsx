"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  Carrot,
  ChefHat,
  ClipboardList,
  FileSpreadsheet,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  ScrollText,
  Settings,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  ToggleRight,
  Trash2,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  getVisibleNavItems,
  type SidebarItem,
  type SidebarItemId,
} from "@/lib/permissions";
import type { MeResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const NAV_ICONS: Record<SidebarItemId, LucideIcon> = {
  dashboard: LayoutDashboard,
  reports: BarChart3,
  billing: Receipt,
  menu: BookOpen,
  "menu-addons": Layers,
  "menu-availability": ToggleRight,
  "menu-import": FileSpreadsheet,
  "menu-settings": UtensilsCrossed,
  "inventory-stock": Package,
  "inventory-ingredients": Carrot,
  "inventory-purchases": ShoppingCart,
  "inventory-wastage": Trash2,
  "inventory-adjustments": SlidersHorizontal,
  "inventory-counts": ClipboardList,
  "inventory-recipes": ChefHat,
  outlets: Store,
  staff: Users,
  settings: Settings,
  "audit-log": ScrollText,
};

const SILENT_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

interface AppShellProps {
  initialMe: MeResponse;
  needsCookieSync?: boolean;
  children: ReactNode;
}

interface SidebarContentProps {
  me: MeResponse;
  items: SidebarItem[];
  pathname: string;
  isSigningOut: boolean;
  onNavigate?: () => void;
  onSignOut: () => void;
}

function SidebarContent({
  me,
  items,
  pathname,
  isSigningOut,
  onNavigate,
  onSignOut,
}: SidebarContentProps) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2 px-4">
        <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
          P
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Pooja POS</p>
          <p className="truncate text-xs text-muted-foreground">
            {me.outlets.length}{" "}
            {me.outlets.length === 1 ? "outlet" : "outlets"}
          </p>
        </div>
      </div>

      <Separator />

      <nav aria-label="Primary navigation" className="flex-1 space-y-1 p-3">
        {items.map((item) => {
          const Icon = NAV_ICONS[item.id];
          const isActive =
            item.href === "/app"
              ? pathname === "/app"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.id}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <Icon className="size-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <Separator />

      <div className="space-y-3 p-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-medium">{me.user.name}</p>
            <Badge variant="secondary">{me.role.name}</Badge>
          </div>
          {me.user.phone ? (
            <p className="truncate text-xs text-muted-foreground">
              {me.user.phone}
            </p>
          ) : null}
        </div>

        <Button
          type="button"
          variant="outline"
          className="w-full justify-start"
          onClick={onSignOut}
          disabled={isSigningOut}
        >
          <LogOut className="mr-2 size-4" />
          {isSigningOut ? "Signing out..." : "Sign out"}
        </Button>
      </div>
    </div>
  );
}

export function AppShell({
  initialMe,
  needsCookieSync = false,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<MeResponse>(initialMe);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const visibleItems = getVisibleNavItems(me.permissions);

  const handleForceLogout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network errors while forcing client redirect to login.
    }
    router.replace("/login?expired=1");
    router.refresh();
  }, [router]);

  const handleSignOut = useCallback(async () => {
    if (isSigningOut) {
      return;
    }
    setIsSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }, [isSigningOut, router]);

  const syncSession = useCallback(async () => {
    try {
      const response = await fetch("/api/me", {
        method: "GET",
        cache: "no-store",
      });

      if (response.status === 401) {
        await handleForceLogout();
        return;
      }

      if (response.ok) {
        const updatedMe = (await response.json()) as MeResponse;
        setMe(updatedMe);
        if (
          updatedMe.role.name === "Owner" &&
          updatedMe.onboarding &&
          !updatedMe.onboarding.isComplete
        ) {
          router.replace("/onboarding");
        }
      }
    } catch {
      // Keep current view on transient network glitches.
    }
  }, [handleForceLogout, router]);

  useEffect(() => {
    if (!needsCookieSync) {
      return;
    }

    let cancelled = false;
    fetch("/api/me", { method: "GET", cache: "no-store" })
      .then(async (response) => {
        if (cancelled) {
          return;
        }
        if (response.status === 401) {
          await handleForceLogout();
          return;
        }
        if (response.ok) {
          const updatedMe = (await response.json()) as MeResponse;
          if (!cancelled) {
            setMe(updatedMe);
          }
        }
      })
      .catch(() => {
        // Keep current view on transient network glitches.
      });

    return () => {
      cancelled = true;
    };
  }, [needsCookieSync, handleForceLogout]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      void (async () => {
        try {
          const refreshRes = await fetch("/api/auth/refresh", {
            method: "POST",
          });
          if (refreshRes.status === 401) {
            await handleForceLogout();
            return;
          }
          if (refreshRes.ok) {
            await syncSession();
          }
        } catch {
          // Ignore transient network outages during background refresh.
        }
      })();
    }, SILENT_REFRESH_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void syncSession();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [handleForceLogout, syncSession]);

  return (
    <div className="flex min-h-screen bg-muted/20">
      <aside className="hidden w-64 shrink-0 border-r bg-card md:block">
        <SidebarContent
          me={me}
          items={visibleItems}
          pathname={pathname}
          isSigningOut={isSigningOut}
          onSignOut={handleSignOut}
        />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b bg-card px-4 md:hidden">
          <div className="flex items-center gap-2">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Open navigation menu"
                  />
                }
              >
                <Menu className="size-4" />
              </SheetTrigger>
              <SheetContent side="left" className="w-64 p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>Navigation</SheetTitle>
                </SheetHeader>
                <SidebarContent
                  me={me}
                  items={visibleItems}
                  pathname={pathname}
                  isSigningOut={isSigningOut}
                  onNavigate={() => setMobileOpen(false)}
                  onSignOut={handleSignOut}
                />
              </SheetContent>
            </Sheet>
            <span className="text-sm font-semibold">Pooja POS</span>
          </div>

          <Badge variant="secondary">{me.role.name}</Badge>
        </header>

        <main className="flex-1 p-4 md:p-8">{children}</main>
      </div>
    </div>
  );
}
