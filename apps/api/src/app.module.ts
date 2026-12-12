import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AdminModule } from './admin/admin.module.js';
import { ImpersonationAuditInterceptor } from './admin/impersonation-audit.interceptor.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { AttendanceModule } from './attendance/attendance.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DayCloseModule } from './day-close/day-close.module.js';
import { EntitlementModule } from './entitlement/entitlement.module.js';
import { ModuleGuard } from './entitlement/guards/module.guard.js';
import { ReadOnlyGuard } from './entitlement/guards/read-only.guard.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';
import { KitchenModule } from './kitchen/kitchen.module.js';
import { LeadsModule } from './leads/leads.module.js';
import { PermissionsGuard } from './auth/guards/permissions.guard.js';
import { MeModule } from './me/me.module.js';
import { MenuModule } from './menu/menu.module.js';
import { MenuSetupModule } from './menu-setup/menu-setup.module.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { StructuredLoggerInterceptor } from './observability/structured-logger.interceptor.js';
import { OfflineSyncModule } from './offline-sync/offline-sync.module.js';
import { OnboardingModule } from './onboarding/onboarding.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { OutletsModule } from './outlets/outlets.module.js';
import { PayrollModule } from './payroll/payroll.module.js';
import { PilotModule } from './pilot/pilot.module.js';
import { PrintingModule } from './printing/printing.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { RedisModule } from './redis/redis.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { StaffModule } from './staff/staff.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';
import { SupportModule } from './support/support.module.js';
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
    AttendanceModule,
    DayCloseModule,
    EntitlementModule,
    InvoicesModule,
    InventoryModule,
    KitchenModule,
    LeadsModule,
    AdminModule,
    MeModule,
    MenuModule,
    MenuSetupModule,
    MessagingModule,
    ObservabilityModule,
    OfflineSyncModule,
    OnboardingModule,
    OrdersModule,
    OutletsModule,
    PayrollModule,
    PilotModule,
    PrintingModule,
    PrivacyModule,
    ReportsModule,
    StaffModule,
    SubscriptionsModule,
    SupportModule,
    TablesModule,
    UploadsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_INTERCEPTOR,
      useClass: StructuredLoggerInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ReadOnlyGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ModuleGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ImpersonationAuditInterceptor,
    },
  ],
})
export class AppModule {}
