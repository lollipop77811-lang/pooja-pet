import { AttendanceMonthManager } from "@/components/attendance/attendance-month-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function AttendanceMonthPage() {
  const { me } = await requireServerPermissions(["staff.manage"]);

  return <AttendanceMonthManager outlets={me.outlets} />;
}
