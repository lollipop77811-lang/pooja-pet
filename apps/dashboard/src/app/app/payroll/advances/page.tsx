import { PayrollAdvancesManager } from "@/components/payroll/payroll-advances-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function PayrollAdvancesPage() {
  await requireServerPermissions(["salary.view"]);

  return <PayrollAdvancesManager />;
}
