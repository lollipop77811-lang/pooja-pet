import { AttendanceRosterManager } from "@/components/attendance/attendance-roster-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function AttendanceRosterPage() {
  const { me } = await requireServerPermissions(["staff.manage"]);

  return <AttendanceRosterManager outlets={me.outlets} />;
}
