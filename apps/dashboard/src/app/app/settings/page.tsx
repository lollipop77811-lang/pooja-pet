import { PlaceholderPage } from "@/components/placeholder-page";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function SettingsPlaceholderPage() {
  await requireServerPermissions(["settings.manage"]);

  return (
    <PlaceholderPage
      title="Settings"
      description="Manage billing plan details, tax settings, and business preferences."
    />
  );
}
