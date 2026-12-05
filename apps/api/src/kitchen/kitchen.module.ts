import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PrintingModule } from '../printing/printing.module.js';
import { PrintingService } from '../printing/printing.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { KitchenController } from './kitchen.controller.js';
import {
  KOT_EVENT_EMITTER,
  KOT_PRINT_GATEWAY,
} from './kitchen-printing.interface.js';
import { KitchenService } from './kitchen.service.js';

@Module({
  imports: [AuditModule, PrintingModule],
  controllers: [KitchenController],
  providers: [
    KitchenService,
    {
      provide: KOT_PRINT_GATEWAY,
      useExisting: PrintingService,
    },
    {
      provide: KOT_EVENT_EMITTER,
      useExisting: RealtimeService,
    },
  ],
  exports: [KitchenService],
})
export class KitchenModule {}
