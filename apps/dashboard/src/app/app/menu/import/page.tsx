import { MenuImportWizard } from "@/components/menu/menu-import-wizard";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function MenuImportPage() {
  await requireServerPermissions(["menu.edit"]);
  return <MenuImportWizard />;
}
