import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PilotModule } from '../pilot/pilot.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { SuperAdminGuard } from './guards/super-admin.guard.js';

@Module({
  imports: [AuthModule, PilotModule, PrivacyModule, SubscriptionsModule],
  controllers: [AdminController],
  providers: [AdminService, SuperAdminGuard],
})
export class AdminModule {}
