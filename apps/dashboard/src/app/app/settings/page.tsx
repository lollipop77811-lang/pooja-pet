import Link from "next/link";
import { ChefHat, Printer, Receipt, Utensils } from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireServerPermissions } from "@/lib/server-auth";

const SETTINGS_SECTIONS = [
  {
    href: "/app/settings/billing",
    title: "Billing & Tax Settings",
    description:
      "Configure GST scheme, legal name, GSTIN, FSSAI number, invoice prefix, service charge, discount approval limit, business day start hour, and bill footer.",
    icon: Receipt,
  },
  {
    href: "/app/settings/tables",
    title: "Dining Areas & Tables",
    description:
      "Organize floor areas and tables for restaurant and hybrid outlets with drag-to-reorder.",
    icon: Utensils,
  },
  {
    href: "/app/settings/printers",
    title: "Printers & Print Agents",
    description:
      "Add LAN receipt/KOT printers, print test pages, pair local print agents, and manage device tokens.",
    icon: Printer,
  },
  {
    href: "/app/settings/kitchen",
    title: "Kitchen & Stations",
    description:
      "Configure kitchen stations, KOT printers per station, category and item routing, and KDS options.",
    icon: ChefHat,
  },
] as const;

export default async function SettingsHubPage() {
  await requireServerPermissions(["settings.manage"]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage outlet billing, floor tables, and receipt printers.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {SETTINGS_SECTIONS.map((section) => {
          const Icon = section.icon;
          return (
            <Link key={section.href} href={section.href} className="block">
              <Card className="h-full transition-colors hover:border-primary/60">
                <CardHeader className="space-y-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="h-5 w-5" />
                  </div>
                  <CardTitle className="text-base">{section.title}</CardTitle>
                  <CardDescription>{section.description}</CardDescription>
                </CardHeader>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
