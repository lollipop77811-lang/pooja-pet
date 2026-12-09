import { AttendanceTodayManager } from "@/components/attendance/attendance-today-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function AttendanceTodayPage() {
  const { me } = await requireServerPermissions(["staff.manage"]);

  return <AttendanceTodayManager outlets={me.outlets} />;
}
