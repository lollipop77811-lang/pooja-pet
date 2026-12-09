import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { RazorpayClientService } from './razorpay-client.service.js';
import { SubscriptionsController } from './subscriptions.controller.js';
import { SubscriptionsService } from './subscriptions.service.js';

@Module({
  imports: [AuditModule],
  controllers: [SubscriptionsController],
  providers: [RazorpayClientService, SubscriptionsService],
  exports: [RazorpayClientService, SubscriptionsService],
})
export class SubscriptionsModule {}
