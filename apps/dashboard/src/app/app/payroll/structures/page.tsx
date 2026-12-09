import { PayrollStructuresManager } from "@/components/payroll/payroll-structures-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function PayrollStructuresPage() {
  await requireServerPermissions(["salary.view"]);

  return <PayrollStructuresManager />;
}
