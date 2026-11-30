import { Global, Module } from '@nestjs/common';
import { PrismaAdminService } from './prisma-admin.service.js';
import { PrismaService } from './prisma.service.js';
import { PrismaMigrateService } from './prisma-migrate.service.js';

@Global()
@Module({
  providers: [PrismaService, PrismaMigrateService, PrismaAdminService],
  exports: [PrismaService, PrismaMigrateService, PrismaAdminService],
})
export class PrismaModule {}
