import Link from "next/link";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  REPORT_DEFINITIONS,
  REPORT_GROUPS,
} from "@/lib/reports-config";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function ReportsIndexPage() {
  const { me } = await requireServerPermissions(["report.view", "stock.view"]);
  const hasReportView = me.permissions.includes("report.view");
  const visibleGroups = hasReportView
    ? REPORT_GROUPS
    : REPORT_GROUPS.filter((g) => g === "Inventory");

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Sales, payments, GST, staff, and cash drawer reports in Asia/Kolkata (IST) business dates.
        </p>
      </div>

      {visibleGroups.map((group) => {
        const items = REPORT_DEFINITIONS.filter((r) => r.group === group);
        return (
          <section key={group} className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              {group}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {items.map((rep) => (
                <Link key={rep.slug} href={`/app/reports/${rep.slug}`}>
                  <Card className="h-full transition-colors hover:border-primary/60">
                    <CardHeader>
                      <CardTitle className="text-base">{rep.title}</CardTitle>
                      <CardDescription>{rep.description}</CardDescription>
                    </CardHeader>
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
