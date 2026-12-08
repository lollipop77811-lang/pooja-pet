import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AdminModule } from './admin/admin.module.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DayCloseModule } from './day-close/day-close.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';
import { KitchenModule } from './kitchen/kitchen.module.js';
import { PermissionsGuard } from './auth/guards/permissions.guard.js';
import { MeModule } from './me/me.module.js';
import { MenuModule } from './menu/menu.module.js';
import { MenuSetupModule } from './menu-setup/menu-setup.module.js';
import { OnboardingModule } from './onboarding/onboarding.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { OutletsModule } from './outlets/outlets.module.js';
import { PrintingModule } from './printing/printing.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { RedisModule } from './redis/redis.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { StaffModule } from './staff/staff.module.js';
import { TablesModule } from './tables/tables.module.js';
import { UploadsModule } from './uploads/uploads.module.js';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    RealtimeModule,
    AuditModule,
    AuthModule,
    ApprovalsModule,
    DayCloseModule,
    InvoicesModule,
    InventoryModule,
    KitchenModule,
    AdminModule,
    MeModule,
    MenuModule,
    MenuSetupModule,
    OnboardingModule,
    OrdersModule,
    OutletsModule,
    PrintingModule,
    ReportsModule,
    StaffModule,
    TablesModule,
    UploadsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
  ],
})
export class AppModule {}
