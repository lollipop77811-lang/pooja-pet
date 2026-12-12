"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  Carrot,
  ChefHat,
  ClipboardList,
  Clock,
  CreditCard,
  FileSpreadsheet,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  ScrollText,
  Settings,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  ToggleRight,
  Trash2,
  UserCog,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { HelpPanel } from "@/components/support/help-panel";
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
  "attendance-today": Clock,
  "attendance-month": CalendarDays,
  "attendance-roster": CalendarCheck,
  "payroll-structures": IndianRupee,
  "payroll-advances": Receipt,
  "payroll-sheets": FileSpreadsheet,
  "settings-staff": UserCog,
  "settings-subscription": CreditCard,
  settings: Settings,
  sync: RefreshCw,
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
  const [entitlementError, setEntitlementError] = useState<{
    code: string;
    message: string;
    upgradeUrl: string;
  } | null>(null);

  useEffect(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await originalFetch(input, init);
      if (response.status === 403) {
        try {
          const payload = (await response.clone().json()) as {
            code?: string;
            message?: string;
            upgradeUrl?: string;
          };
          if (
            payload.code === "PLAN_LIMIT" ||
            payload.code === "MODULE_NOT_IN_PLAN" ||
            payload.code === "ACCOUNT_READ_ONLY"
          ) {
            setEntitlementError({
              code: payload.code,
              message:
                payload.message ??
                "This action is restricted by your current subscription plan.",
              upgradeUrl: payload.upgradeUrl ?? "/app/settings/subscription",
            });
          }
        } catch {
          // Ignore non-JSON 403 bodies
        }
      }
      return response;
    };
    return () => {
      window.fetch = originalFetch;
    };
  }, []);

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
        {me.impersonation ? (
          <ImpersonationBanner
            impersonation={me.impersonation}
            onEndSession={() => void handleSignOut()}
          />
        ) : null}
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

        <main className="flex-1 p-4 md:p-8">
          <div className="mb-4 flex justify-end">
            <HelpPanel outlets={me.outlets} />
          </div>
          <SubscriptionBanners subscription={me.subscription} />
          {children}
        </main>
      </div>

      <Dialog
        open={entitlementError !== null}
        onOpenChange={(open) => {
          if (!open) setEntitlementError(null);
        }}
      >
        <DialogContent data-testid="entitlement-error-dialog">
          <DialogHeader>
            <DialogTitle>
              {entitlementError?.code === "ACCOUNT_READ_ONLY"
                ? "Account in Read-Only Mode"
                : entitlementError?.code === "MODULE_NOT_IN_PLAN"
                  ? "Module Not Included in Plan"
                  : "Plan Limit Reached"}
            </DialogTitle>
            <DialogDescription>{entitlementError?.message}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setEntitlementError(null)}
            >
              Close
            </Button>
            <Link
              className={buttonVariants({ variant: "default" })}
              href="/app/settings/subscription"
              onClick={() => setEntitlementError(null)}
            >
              Upgrade / Manage Plan
            </Link>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function daysUntil(isoDate: string | null | undefined): number | null {
  if (!isoDate) return null;
  const ms = new Date(isoDate).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 86_400_000));
}

function SubscriptionBanners({
  subscription,
}: {
  subscription: MeResponse["subscription"];
}) {
  if (!subscription) return null;

  if (
    subscription.status === "SUSPENDED" ||
    subscription.status === "CANCELLED"
  ) {
    return (
      <div
        data-testid="subscription-banner-readonly"
        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
      >
        <span>
          <strong>Read-only mode:</strong> Your subscription is{" "}
          {subscription.status.toLowerCase()}. You can view and export data, but
          creating orders, bills, or new records is disabled.
        </span>
        <Link
          className={buttonVariants({ size: "sm", variant: "default" })}
          href="/app/settings/subscription"
        >
          Renew Subscription
        </Link>
      </div>
    );
  }

  if (subscription.status === "PAST_DUE") {
    const graceDays = daysUntil(subscription.graceEndsAt);
    return (
      <div
        data-testid="subscription-banner-pastdue"
        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
      >
        <span>
          <strong>Payment failed.</strong>{" "}
          {graceDays !== null
            ? `${graceDays} day(s) of grace left before read-only mode.`
            : "Please update your payment method to avoid interruption."}
        </span>
        <Link
          className={buttonVariants({ size: "sm", variant: "default" })}
          href="/app/settings/subscription"
        >
          Update payment
        </Link>
      </div>
    );
  }

  if (
    subscription.status === "TRIAL" ||
    subscription.status === "TRIALING"
  ) {
    const trialDaysLeft = daysUntil(subscription.trialEndsAt);
    if (trialDaysLeft !== null && trialDaysLeft <= 3) {
      return (
        <div
          data-testid="subscription-banner-trial"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <span>
            <strong>Trial ending soon:</strong> {trialDaysLeft} day(s) left in
            your free trial.
          </span>
          <Link
            className={buttonVariants({ size: "sm", variant: "default" })}
            href="/app/settings/subscription"
          >
            Upgrade Plan
          </Link>
        </div>
      );
    }
  }

  return null;
}

function ImpersonationBanner({
  impersonation,
  onEndSession,
}: {
  impersonation: NonNullable<MeResponse["impersonation"]>;
  onEndSession: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState<number>(() => {
    if (!impersonation.expiresAt) return 30 * 60;
    return Math.max(
      0,
      Math.floor((new Date(impersonation.expiresAt).getTime() - Date.now()) / 1000),
    );
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!impersonation.expiresAt) return;
      const next = Math.max(
        0,
        Math.floor((new Date(impersonation.expiresAt).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(next);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [impersonation.expiresAt]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div
      data-testid="impersonation-banner"
      className="flex flex-wrap items-center justify-between gap-3 bg-red-600 px-4 py-2 text-sm font-medium text-white"
    >
      <span>
        Support session by {impersonation.adminName}: {impersonation.reason}. Ends in{" "}
        {mins}:{secs}
      </span>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={onEndSession}
      >
        End session
      </Button>
    </div>
  );
}
