import Link from "next/link";
import { OutletsManager } from "@/components/outlets/outlets-manager";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireServerPermissions } from "@/lib/server-auth";
import type { OutletRecord } from "@/lib/types";

export default async function OutletsPage() {
  const { me, runner } = await requireServerPermissions([
    "outlet.manage",
    "staff.manage",
  ]);

  const outletsResult = await runner.call<OutletRecord[]>(
    "/outlets",
    { method: "GET" },
    "Unable to load outlets."
  );

  if (outletsResult.status !== "ok") {
    return (
      <div className="mx-auto max-w-4xl">
        <Card>
          <CardHeader>
            <CardTitle>Unable to load outlets</CardTitle>
            <CardDescription>
              {outletsResult.status === "error"
                ? outletsResult.message
                : "Please sign in again."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/app/outlets">
              <Button type="button">Try again</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <OutletsManager
      initialOutlets={outletsResult.data}
      permissions={me.permissions}
      plan={me.plan ?? null}
    />
  );
}
