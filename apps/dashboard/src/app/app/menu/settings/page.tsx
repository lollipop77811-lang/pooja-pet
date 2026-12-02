import Link from "next/link";
import { MenuSettingsManager } from "@/components/menu/menu-settings-manager";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireServerPermissions } from "@/lib/server-auth";
import type {
  MenuCategoryRecord,
  SalesChannelRecord,
  TaxRuleRecord,
} from "@/lib/types";

export default async function MenuSettingsPage() {
  const { me, runner } = await requireServerPermissions(["menu.edit"]);

  const [categoriesResult, taxRulesResult, channelsResult] = await Promise.all([
    runner.call<MenuCategoryRecord[]>(
      "/categories",
      { method: "GET" },
      "Unable to load categories."
    ),
    runner.call<TaxRuleRecord[]>(
      "/tax-rules",
      { method: "GET" },
      "Unable to load tax rules."
    ),
    runner.call<SalesChannelRecord[]>(
      "/sales-channels",
      { method: "GET" },
      "Unable to load sales channels."
    ),
  ]);

  if (
    categoriesResult.status !== "ok" ||
    taxRulesResult.status !== "ok" ||
    channelsResult.status !== "ok"
  ) {
    const firstError =
      categoriesResult.status === "error"
        ? categoriesResult.message
        : taxRulesResult.status === "error"
          ? taxRulesResult.message
          : channelsResult.status === "error"
            ? channelsResult.message
            : "Please sign in again.";

    return (
      <div className="mx-auto max-w-4xl">
        <Card>
          <CardHeader>
            <CardTitle>Unable to load menu settings</CardTitle>
            <CardDescription>{firstError}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/app/menu/settings">
              <Button type="button">Try again</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <MenuSettingsManager
      initialCategories={categoriesResult.data}
      initialTaxRules={taxRulesResult.data}
      initialSalesChannels={channelsResult.data}
      permissions={me.permissions}
    />
  );
}
