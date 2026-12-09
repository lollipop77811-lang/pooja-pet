import { StaffSettingsManager } from "@/components/settings/staff-settings-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function StaffSettingsPage() {
  const { me } = await requireServerPermissions(["staff.manage"]);

  return <StaffSettingsManager outlets={me.outlets} />;
}
