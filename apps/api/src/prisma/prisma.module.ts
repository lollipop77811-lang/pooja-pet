import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { PrismaMigrateService } from './prisma-migrate.service.js';

@Global()
@Module({
  providers: [PrismaService, PrismaMigrateService],
  exports: [PrismaService, PrismaMigrateService],
})
export class PrismaModule {}
