import Link from "next/link";
import { StaffManager } from "@/components/staff/staff-manager";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireServerPermissions } from "@/lib/server-auth";
import type {
  OutletRecord,
  StaffMemberRecord,
  StaffRoleOption,
} from "@/lib/types";

export default async function StaffPage() {
  const { me, runner } = await requireServerPermissions(["staff.manage"]);

  const staffResult = await runner.call<StaffMemberRecord[]>(
    "/staff",
    { method: "GET" },
    "Unable to load staff."
  );
  const rolesResult =
    staffResult.status === "ok"
      ? await runner.call<StaffRoleOption[]>(
          "/staff/roles",
          { method: "GET" },
          "Unable to load roles."
        )
      : null;
  const outletsResult =
    rolesResult?.status === "ok"
      ? await runner.call<OutletRecord[]>(
          "/outlets",
          { method: "GET" },
          "Unable to load outlets."
        )
      : null;

  if (
    staffResult.status !== "ok" ||
    rolesResult?.status !== "ok" ||
    outletsResult?.status !== "ok"
  ) {
    const message =
      staffResult.status === "error"
        ? staffResult.message
        : rolesResult?.status === "error"
          ? rolesResult.message
          : outletsResult?.status === "error"
            ? outletsResult.message
            : "Please sign in again.";

    return (
      <div className="mx-auto max-w-4xl">
        <Card>
          <CardHeader>
            <CardTitle>Unable to load staff</CardTitle>
            <CardDescription>{message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/app/staff">
              <Button type="button">Try again</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <StaffManager
      initialStaff={staffResult.data}
      roles={rolesResult.data}
      outlets={outletsResult.data}
      currentUserId={me.user.id}
      currentUserRole={me.role.name}
    />
  );
}
