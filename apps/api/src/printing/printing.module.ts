import { Module } from '@nestjs/common';
import { PrintDevicesController } from './print-devices.controller.js';
import { PrintersController } from './printers.controller.js';
import { PrintingService } from './printing.service.js';

@Module({
  controllers: [PrintersController, PrintDevicesController],
  providers: [PrintingService],
  exports: [PrintingService],
})
export class PrintingModule {}
