import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { PrintingModule } from '../printing/printing.module.js';
import { DayCloseController } from './day-close.controller.js';
import { DayCloseService } from './day-close.service.js';

@Module({
  imports: [AuditModule, ApprovalsModule, PrintingModule],
  controllers: [DayCloseController],
  providers: [DayCloseService],
  exports: [DayCloseService],
})
export class DayCloseModule {}
