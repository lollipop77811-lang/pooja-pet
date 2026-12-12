import { OnboardingChecklist } from "@/components/onboarding/onboarding-checklist";
import { PlaceholderPage } from "@/components/placeholder-page";
import {
  DashboardHome,
  type OutletHomeOverview,
} from "@/components/reports/dashboard-home";
import { requireServerPermissions } from "@/lib/server-auth";
import type { OnboardingChecklistResponse } from "@/lib/types";
import {
  addDaysYmd,
  getTodayIstDate,
  type ReportData,
} from "@/lib/reports-config";

interface DaySessionCurrentDto {
  status: "NOT_OPENED" | "OPEN" | "CLOSED";
  session: { differencePaise: number | null } | null;
}

interface OrderListDto {
  status: string;
}

interface StockAlertSummaryDto {
  lowStock: Array<{ ingredientId: string }>;
  negativeStock: Array<{ ingredientId: string }>;
}

interface OutboxFailedDto {
  id: string;
  type: string;
  lastError: string | null;
}

interface PosDeviceDto {
  id: string;
  name: string;
  deviceCode: string;
  lastSyncedAt: string | null;
  revokedAt: string | null;
}

interface SyncReviewDto {
  id: string;
  reason: string;
  status: string;
}

async function computeSyncAlerts(
  me: Awaited<ReturnType<typeof requireServerPermissions>>["me"],
  runner: Awaited<ReturnType<typeof requireServerPermissions>>["runner"],
  overviews: OutletHomeOverview[],
) {
  let staleDevicesCount = 0;
  let pendingReviewsCount = 0;
  if (!me.permissions.includes("report.view") && !me.permissions.includes("settings.manage")) {
    return { staleDevicesCount, pendingReviewsCount };
  }
  const nowMs = Date.now();
  const istHour = new Date(nowMs + 330 * 60_000).getUTCHours();
  const isBusinessHours = istHour >= 8 && istHour <= 23;
  const twoHoursMs = 2 * 60 * 60 * 1000;

  const syncChecks = await Promise.all(
    me.outlets.map(async (outlet, idx) => {
      const [devRes, revRes] = await Promise.all([
        runner.call<PosDeviceDto[]>(
          `/outlets/${outlet.id}/pos-devices`,
          { method: "GET" },
          "Unable to load POS devices.",
        ),
        runner.call<SyncReviewDto[]>(
          `/sync/review?outletId=${outlet.id}&status=PENDING`,
          { method: "GET" },
          "Unable to load sync reviews.",
        ),
      ]);
      let stale = 0;
      const dayOpen = overviews[idx]?.dayStatus === "OPEN";
      if ((isBusinessHours || dayOpen) && devRes.status === "ok" && Array.isArray(devRes.data)) {
        stale = devRes.data.filter((d) => {
          if (d.revokedAt) return false;
          if (!d.lastSyncedAt) return true;
          return nowMs - new Date(d.lastSyncedAt).getTime() > twoHoursMs;
        }).length;
      }
      const pending =
        revRes.status === "ok" && Array.isArray(revRes.data) ? revRes.data.length : 0;
      return { stale, pending };
    }),
  );

  for (const item of syncChecks) {
    staleDevicesCount += item.stale;
    pendingReviewsCount += item.pending;
  }
  return { staleDevicesCount, pendingReviewsCount };
}

export default async function DashboardHomePage() {
  const { me, runner } = await requireServerPermissions([]);

  if (!me.permissions.includes("report.view")) {
    return (
      <PlaceholderPage
        title={`Welcome, ${me.user.name}`}
        description="Use the navigation menu to manage your assigned restaurant operations."
      />
    );
  }

  const today = getTodayIstDate();
  const lastWeekSameDay = addDaysYmd(today, -7);

  const overviews: OutletHomeOverview[] = await Promise.all(
    me.outlets.map(async (outlet) => {
      const [todaySalesRes, lastWeekSalesRes, payRes, itemsRes, dayRes, ordersRes] =
        await Promise.all([
          runner.call<ReportData>(
            `/reports/daily-sales?outletIds=${outlet.id}&fromDate=${today}&toDate=${today}`,
            { method: "GET" },
            "Unable to load today's sales.",
          ),
          runner.call<ReportData>(
            `/reports/daily-sales?outletIds=${outlet.id}&fromDate=${lastWeekSameDay}&toDate=${lastWeekSameDay}`,
            { method: "GET" },
            "Unable to load last week's sales.",
          ),
          runner.call<ReportData>(
            `/reports/payment-modes?outletIds=${outlet.id}&fromDate=${today}&toDate=${today}`,
            { method: "GET" },
            "Unable to load payment modes.",
          ),
          runner.call<ReportData>(
            `/reports/item-sales?outletIds=${outlet.id}&fromDate=${today}&toDate=${today}`,
            { method: "GET" },
            "Unable to load top items.",
          ),
          runner.call<DaySessionCurrentDto>(
            `/day-sessions/current?outletId=${outlet.id}`,
            { method: "GET" },
            "Unable to load day status.",
          ),
          runner.call<OrderListDto[]>(
            `/orders?outletId=${outlet.id}`,
            { method: "GET" },
            "Unable to load orders.",
          ),
        ]);

      const todayRow = todaySalesRes.status === "ok" ? todaySalesRes.data.rows[0] : undefined;
      const lastWeekRow =
        lastWeekSalesRes.status === "ok" ? lastWeekSalesRes.data.rows[0] : undefined;

      const paySplitMap = new Map<string, number>();
      if (payRes.status === "ok") {
        for (const r of payRes.data.rows) {
          const m = String(r.method ?? "OTHER");
          paySplitMap.set(m, (paySplitMap.get(m) ?? 0) + Number(r.collectedPaise ?? 0));
        }
      }

      const topItems =
        itemsRes.status === "ok"
          ? itemsRes.data.rows.slice(0, 5).map((r: Record<string, string | number>) => ({
              itemName: String(r.itemName ?? ""),
              variantName: String(r.variantName ?? ""),
              qtySold: Number(r.qtySold ?? 0),
              netPaise: Number(r.netPaise ?? 0),
            }))
          : [];

      const openOrdersCount =
        ordersRes.status === "ok"
          ? ordersRes.data.filter(
              (ord: OrderListDto) =>
                ord.status === "OPEN" ||
                ord.status === "HELD" ||
                ord.status === "BILLED",
            ).length
          : 0;

      return {
        outletId: outlet.id,
        outletName: outlet.name,
        outletCode: outlet.code,
        todayNetSalesPaise: Number(
          todayRow?.netAfterCreditNotesPaise ?? todayRow?.netSalesPaise ?? 0,
        ),
        todayBills: Number(todayRow?.bills ?? 0),
        todayAvgBillPaise: Number(todayRow?.averageBillValuePaise ?? 0),
        lastWeekNetSalesPaise: Number(
          lastWeekRow?.netAfterCreditNotesPaise ?? lastWeekRow?.netSalesPaise ?? 0,
        ),
        lastWeekBills: Number(lastWeekRow?.bills ?? 0),
        openOrdersCount,
        dayStatus: dayRes.status === "ok" ? dayRes.data.status : "NOT_OPENED",
        dayDifferencePaise:
          dayRes.status === "ok" ? (dayRes.data.session?.differencePaise ?? null) : null,
        paymentSplit: [...paySplitMap.entries()].map(([method, amountPaise]) => ({
          method,
          amountPaise,
        })),
        topItems,
      };
    }),
  );

  const canViewStock =
    me.permissions.includes("stock.view") || me.permissions.includes("stock.manage");
  const canManageStock = me.permissions.includes("stock.manage");

  let lowStockCount = 0;
  let negativeStockCount = 0;
  if (canViewStock) {
    const alertResults = await Promise.all(
      me.outlets.map((outlet) =>
        runner.call<StockAlertSummaryDto>(
          `/stock/alerts?outletId=${outlet.id}`,
          { method: "GET" },
          "Unable to load stock alerts.",
        ),
      ),
    );
    for (const r of alertResults) {
      if (r.status === "ok") {
        lowStockCount += r.data.lowStock?.length ?? 0;
        negativeStockCount += r.data.negativeStock?.length ?? 0;
      }
    }
  }

  let failedOutboxEvents: OutboxFailedDto[] = [];
  if (canManageStock) {
    const outboxRes = await runner.call<OutboxFailedDto[]>(
      "/stock/outbox?status=FAILED",
      { method: "GET" },
      "Unable to load failed stock events.",
    );
    if (outboxRes.status === "ok" && Array.isArray(outboxRes.data)) {
      failedOutboxEvents = outboxRes.data;
    }
  }

  const syncAlerts = await computeSyncAlerts(me, runner, overviews);

  let checklist: OnboardingChecklistResponse | null = null;
  const checklistRes = await runner.call<OnboardingChecklistResponse>(
    "/onboarding/checklist",
    { method: "GET" },
    "Unable to load onboarding checklist.",
  );
  if (checklistRes.status === "ok") {
    checklist = checklistRes.data;
  }

  return (
    <>
      {checklist ? <OnboardingChecklist checklist={checklist} /> : null}
      <DashboardHome
        todayDate={today}
        lastWeekDate={lastWeekSameDay}
        userPermissions={me.permissions}
        overviews={overviews}
        inventoryAlerts={{
          lowStockCount,
          negativeStockCount,
          failedOutboxEvents,
        }}
        syncAlerts={syncAlerts}
      />
    </>
  );
}
