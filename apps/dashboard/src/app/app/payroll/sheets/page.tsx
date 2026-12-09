import { PayrollSheetsManager } from "@/components/payroll/payroll-sheets-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function PayrollSheetsPage() {
  const { me } = await requireServerPermissions(["salary.view"]);

  return <PayrollSheetsManager outlets={me.outlets} />;
}
