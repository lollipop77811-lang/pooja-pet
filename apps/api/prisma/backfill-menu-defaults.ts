import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedTenantMenuDefaults } from '../src/prisma/tenant-menu-defaults.js';

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DATABASE_URL_MIGRATE || process.env.DATABASE_URL,
    },
  },
});

async function main() {
  const tenants = await prisma.tenant.findMany({
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  });

  console.log(`Found ${tenants.length} tenant(s) to backfill.`);

  for (const tenant of tenants) {
    await prisma.$transaction(async (tx) => {
      await seedTenantMenuDefaults(tx, tenant.id);
    });
    console.log(`Backfilled menu defaults for tenant "${tenant.name}" (${tenant.id})`);
  }

  console.log('Menu defaults backfill complete.');
}

main()
  .catch((error) => {
    console.error('Backfill failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
