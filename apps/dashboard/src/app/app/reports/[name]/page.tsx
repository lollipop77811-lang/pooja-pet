import { notFound } from "next/navigation";
import { ReportViewer } from "@/components/reports/report-viewer";
import {
  getDateRangeForPreset,
  getReportDefinition,
  type ReportData,
} from "@/lib/reports-config";
import { requireServerPermissions } from "@/lib/server-auth";
import type { MenuCategoryRecord, OutletRecord } from "@/lib/types";

export default async function ReportDetailPage({
  params,
}: {
  params: Promise<{ name: string }>;
}) {
  const { name } = await params;
  const definition = getReportDefinition(name);
  if (!definition) {
    notFound();
  }

  const { me, runner } = await requireServerPermissions(
    definition.group === "Inventory" ? ["report.view", "stock.view"] : ["report.view"],
  );
  const isMultiOutletOwner =
    me.role.name === "Owner" || me.permissions.includes("outlet.manage");

  const { fromDate, toDate } = getDateRangeForPreset("this-month");

  const [outletsRes, categoriesRes, initialReportRes] = await Promise.all([
    runner.call<OutletRecord[]>(
      "/outlets",
      { method: "GET" },
      "Unable to load outlets.",
    ),
    definition.supportsCategoryFilter
      ? runner.call<MenuCategoryRecord[]>(
          "/categories",
          { method: "GET" },
          "Unable to load categories.",
        )
      : Promise.resolve({ status: "ok" as const, data: [] as MenuCategoryRecord[] }),
    runner.call<ReportData>(
      `/reports/${definition.slug}?fromDate=${fromDate}&toDate=${toDate}`,
      { method: "GET" },
      "Unable to load report.",
    ),
  ]);

  const allOutlets = outletsRes.status === "ok" ? outletsRes.data : [];
  const accessibleOutlets =
    isMultiOutletOwner || me.outlets.length === 0
      ? allOutlets
      : allOutlets.filter((o) => me.outlets.some((mo) => mo.id === o.id));
  const categories = categoriesRes.status === "ok" ? categoriesRes.data : [];

  return (
    <ReportViewer
      definition={definition}
      outlets={accessibleOutlets}
      categories={categories}
      isMultiOutletOwner={isMultiOutletOwner}
      initialFromDate={fromDate}
      initialToDate={toDate}
      initialData={initialReportRes.status === "ok" ? initialReportRes.data : null}
      initialError={
        initialReportRes.status === "error" ? initialReportRes.message : null
      }
    />
  );
}
