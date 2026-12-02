import Link from "next/link";
import { AddonGroupsManager } from "@/components/menu/addon-groups-manager";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireServerPermissions } from "@/lib/server-auth";
import type { AddonGroupRecord } from "@/lib/types";

export default async function AddonGroupsPage() {
  const { runner } = await requireServerPermissions(["menu.edit"]);

  const groupsResult = await runner.call<AddonGroupRecord[]>(
    "/addon-groups",
    { method: "GET" },
    "Unable to load add-on groups."
  );

  if (groupsResult.status !== "ok") {
    return (
      <div className="mx-auto max-w-4xl">
        <Card>
          <CardHeader>
            <CardTitle>Unable to load add-on groups</CardTitle>
            <CardDescription>
              {groupsResult.status === "error"
                ? groupsResult.message
                : "Please sign in again."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/app/menu/addons">
              <Button type="button">Try again</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <AddonGroupsManager initialGroups={groupsResult.data} />;
}
