import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaService, withTenant } from './prisma.service.js';
import { PrismaMigrateService } from './prisma-migrate.service.js';
import { randomUUID } from 'crypto';

describe('PrismaService with RLS (Row-Level Security)', () => {
  let appPrisma: PrismaService | null = null;
  let ownerPrisma: PrismaMigrateService | null = null;
  let isDbAvailable = false;

  beforeAll(async () => {
    try {
      appPrisma = new PrismaService();
      ownerPrisma = new PrismaMigrateService();
      await ownerPrisma.$queryRaw`SELECT 1`;
      await appPrisma.$queryRaw`SELECT 1`;
      isDbAvailable = true;
    } catch {
      isDbAvailable = false;
    }
  });

  afterAll(async () => {
    if (appPrisma) await appPrisma.$disconnect().catch(() => {});
    if (ownerPrisma) await ownerPrisma.$disconnect().catch(() => {});
  });

  it('should enforce tenant isolation via withTenant and RLS', async (ctx) => {
    if (!isDbAvailable || !appPrisma || !ownerPrisma) {
      ctx.skip();
      return;
    }

    const tenant1Id = randomUUID();
    const tenant2Id = randomUUID();

    // 1. Create tenant 1 using withTenant (generate tenantId first, set config, then insert)
    await withTenant(appPrisma, tenant1Id, async (tx) => {
      await tx.tenant.create({
        data: {
          id: tenant1Id,
          name: 'RLS Tenant Alpha',
          status: 'ACTIVE',
        },
      });
      await tx.outlet.create({
        data: {
          tenantId: tenant1Id,
          name: 'Alpha Kitchen',
          code: 'ALP001',
          businessType: 'CLOUD_KITCHEN',
          address: 'Alpha St 1',
        },
      });
    });

    // 2. Create tenant 2 using withTenant
    await withTenant(appPrisma, tenant2Id, async (tx) => {
      await tx.tenant.create({
        data: {
          id: tenant2Id,
          name: 'RLS Tenant Beta',
          status: 'ACTIVE',
        },
      });
      await tx.outlet.create({
        data: {
          tenantId: tenant2Id,
          name: 'Beta Diner',
          code: 'BET001',
          businessType: 'RESTAURANT',
          address: 'Beta Ave 2',
        },
      });
    });

    // 3. Tenant 1 query sees ONLY Tenant 1 outlet
    const tenant1Outlets = await withTenant(appPrisma, tenant1Id, async (tx) => {
      return tx.outlet.findMany();
    });
    expect(tenant1Outlets).toHaveLength(1);
    expect(tenant1Outlets[0].code).toBe('ALP001');

    // 4. Tenant 2 query sees ONLY Tenant 2 outlet
    const tenant2Outlets = await withTenant(appPrisma, tenant2Id, async (tx) => {
      return tx.outlet.findMany();
    });
    expect(tenant2Outlets).toHaveLength(1);
    expect(tenant2Outlets[0].code).toBe('BET001');

    // 5. Bare app_user query without withTenant returns 0 rows due to RLS
    const bareOutlets = await appPrisma.outlet.findMany({
      where: { tenantId: { in: [tenant1Id, tenant2Id] } },
    });
    expect(bareOutlets).toHaveLength(0);

    // 6. Cleanup test records using ownerPrisma
    await ownerPrisma.outlet.deleteMany({
      where: { tenantId: { in: [tenant1Id, tenant2Id] } },
    });
    await ownerPrisma.tenant.deleteMany({
      where: { id: { in: [tenant1Id, tenant2Id] } },
    });
  });
});
