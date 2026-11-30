import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Prisma client using ADMIN_DATABASE_URL (Postgres role: admin_reader with BYPASSRLS
 * and SELECT-only privileges on tenant, outlet, app_user, and plan).
 * Used ONLY by cross-tenant Super Admin read endpoints.
 */
@Injectable()
export class PrismaAdminService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const adminUrl = process.env.ADMIN_DATABASE_URL;
    if (!adminUrl) {
      throw new Error('ADMIN_DATABASE_URL environment variable is required');
    }
    super({
      datasources: {
        db: {
          url: adminUrl,
        },
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
