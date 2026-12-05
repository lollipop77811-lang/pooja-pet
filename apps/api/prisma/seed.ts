import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { seedDemoTenants } from './demo-seed.js';

// Seed script connects with DATABASE_URL_MIGRATE (database owner role)
const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DATABASE_URL_MIGRATE || process.env.DATABASE_URL,
    },
  },
});

const SEED_PLANS = [
  {
    code: 'trial',
    name: 'Trial',
    maxOutlets: 1,
    maxUsers: 5,
    modules: ['orders', 'kds'],
    priceMonthlyPaise: 0,
  },
  {
    code: 'starter',
    name: 'Starter',
    maxOutlets: 2,
    maxUsers: 15,
    modules: ['orders', 'kds', 'inventory'],
    priceMonthlyPaise: 99900,
  },
  {
    code: 'growth',
    name: 'Growth',
    maxOutlets: 10,
    maxUsers: 50,
    modules: ['orders', 'kds', 'inventory', 'reports', 'aggregators'],
    priceMonthlyPaise: 249900,
  },
] as const;

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run demo/dev seed script when NODE_ENV=production');
  }

  console.log('🌱 Starting database seed...');

  for (const planDef of SEED_PLANS) {
    const plan = await prisma.plan.upsert({
      where: { code: planDef.code },
      update: {
        name: planDef.name,
        maxOutlets: planDef.maxOutlets,
        maxUsers: planDef.maxUsers,
        modules: [...planDef.modules],
        priceMonthlyPaise: planDef.priceMonthlyPaise,
      },
      create: {
        code: planDef.code,
        name: planDef.name,
        maxOutlets: planDef.maxOutlets,
        maxUsers: planDef.maxUsers,
        modules: [...planDef.modules],
        priceMonthlyPaise: planDef.priceMonthlyPaise,
      },
    });
    console.log(
      `✅ Seeded plan: ${plan.code} (max_outlets=${plan.maxOutlets}, max_users=${plan.maxUsers}) [ID: ${plan.id}]`,
    );
  }

  // Remove any obsolete permission codes not in GLOBAL_PERMISSIONS
  const validCodes = GLOBAL_PERMISSIONS.map((p) => p.code);
  await prisma.permission.deleteMany({
    where: { code: { notIn: validCodes } },
  });

  const permissionIdByCode = new Map<string, string>();
  for (const perm of GLOBAL_PERMISSIONS) {
    const upserted = await prisma.permission.upsert({
      where: { code: perm.code },
      update: { description: perm.description },
      create: perm,
    });
    permissionIdByCode.set(upserted.code, upserted.id);
  }

  console.log(`✅ Seeded ${GLOBAL_PERMISSIONS.length} global permissions`);

  for (const [roleName, permCodes] of Object.entries(SYSTEM_ROLE_PERMISSIONS)) {
    let role = await prisma.role.findFirst({
      where: { tenantId: null, name: roleName, isSystem: true },
    });
    if (!role) {
      role = await prisma.role.create({
        data: {
          tenantId: null,
          name: roleName,
          isSystem: true,
        },
      });
    }

    await prisma.rolePermission.deleteMany({
      where: { roleId: role.id },
    });

    const rolePermData = permCodes
      .map((code) => {
        const permissionId = permissionIdByCode.get(code);
        return permissionId ? { roleId: role.id, permissionId } : null;
      })
      .filter((row): row is { roleId: string; permissionId: string } => row !== null);

    if (rolePermData.length > 0) {
      await prisma.rolePermission.createMany({ data: rolePermData });
    }
  }

  console.log(
    `✅ Seeded ${Object.keys(SYSTEM_ROLE_PERMISSIONS).length} global system roles and mapped permissions`,
  );

  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD;

  if (superAdminEmail && superAdminPassword) {
    const passwordHash = await argon2.hash(superAdminPassword);
    const admin = await prisma.superAdmin.upsert({
      where: { email: superAdminEmail },
      update: { passwordHash },
      create: {
        email: superAdminEmail,
        passwordHash,
      },
    });
    console.log(`✅ Seeded super admin: ${admin.email} [ID: ${admin.id}]`);
  } else {
    console.warn(
      '⚠️ SUPER_ADMIN_EMAIL or SUPER_ADMIN_PASSWORD not set; skipping super_admin seed.',
    );
  }

  await seedDemoTenants(prisma);

  // Ensure every existing outlet has a default "Kitchen" station
  const allOutlets = await prisma.outlet.findMany({
    select: { id: true, tenantId: true },
  });
  let createdStations = 0;
  for (const outlet of allOutlets) {
    const existingDefault = await prisma.kitchenStation.findFirst({
      where: {
        tenantId: outlet.tenantId,
        outletId: outlet.id,
        isDefault: true,
        archivedAt: null,
      },
      select: { id: true },
    });
    if (!existingDefault) {
      await prisma.kitchenStation.create({
        data: {
          tenantId: outlet.tenantId,
          outletId: outlet.id,
          name: 'Kitchen',
          isDefault: true,
          sortOrder: 0,
        },
      });
      createdStations += 1;
    }
  }
  console.log(`✅ Verified default "Kitchen" station for ${allOutlets.length} outlets (created ${createdStations})`);
}

main()
  .catch((e) => {
    console.error('❌ Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
