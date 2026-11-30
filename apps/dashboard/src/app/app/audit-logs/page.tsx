import { PlaceholderPage } from "@/components/placeholder-page";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function AuditLogsPlaceholderPage() {
  await requireServerPermissions(["settings.manage"]);

  return (
    <PlaceholderPage
      title="Audit log"
      description="Review security events, staff changes, and account activity across your business."
    />
  );
}
