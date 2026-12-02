import type { Prisma } from '@prisma/client';

export const DEFAULT_SALES_CHANNELS = [
  { code: 'DINE_IN', name: 'Dine-in', sortOrder: 1 },
  { code: 'TAKEAWAY', name: 'Takeaway', sortOrder: 2 },
  { code: 'ONLINE', name: 'Online', sortOrder: 3 },
] as const;

export const DEFAULT_TAX_RULES = [
  { name: 'GST 0%', rateBp: 0, isDefault: false },
  { name: 'GST 5%', rateBp: 500, isDefault: true },
  { name: 'GST 12%', rateBp: 1200, isDefault: false },
  { name: 'GST 18%', rateBp: 1800, isDefault: false },
] as const;

export async function seedTenantMenuDefaults(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  for (const channel of DEFAULT_SALES_CHANNELS) {
    await tx.salesChannel.upsert({
      where: {
        tenantId_code: {
          tenantId,
          code: channel.code,
        },
      },
      update: {},
      create: {
        tenantId,
        code: channel.code,
        name: channel.name,
        sortOrder: channel.sortOrder,
      },
    });
  }

  const existingTaxRules = await tx.taxRule.findMany({
    where: { tenantId, archivedAt: null },
    select: { name: true, rateBp: true, isDefault: true },
  });
  const hasAnyDefault = existingTaxRules.some((r) => r.isDefault);
  const existingRateSet = new Set(existingTaxRules.map((r) => r.rateBp));

  for (const rule of DEFAULT_TAX_RULES) {
    if (existingRateSet.has(rule.rateBp)) {
      continue;
    }
    await tx.taxRule.create({
      data: {
        tenantId,
        name: rule.name,
        rateBp: rule.rateBp,
        isDefault: !hasAnyDefault && rule.isDefault,
      },
    });
  }
}
