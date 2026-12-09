import { SubscriptionManager } from "@/components/settings/subscription-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function SubscriptionSettingsPage() {
  await requireServerPermissions(["settings.manage"]);

  return <SubscriptionManager />;
}
