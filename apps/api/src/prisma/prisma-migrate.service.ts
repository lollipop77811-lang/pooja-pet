import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Prisma client using DATABASE_URL_MIGRATE (owner role: 'app').
 * Used ONLY for database migrations, administrative bootstrapping, and database seeds.
 * Connects as the database owner.
 */
@Injectable()
export class PrismaMigrateService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({
      datasources: {
        db: {
          url: process.env.DATABASE_URL_MIGRATE,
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
