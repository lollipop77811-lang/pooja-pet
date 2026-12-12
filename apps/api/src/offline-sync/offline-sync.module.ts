import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { KitchenModule } from '../kitchen/kitchen.module.js';
import { PosDevicesController } from './pos-devices.controller.js';
import { PosDevicesService } from './pos-devices.service.js';
import { SyncController } from './sync.controller.js';
import { SyncService } from './sync.service.js';

@Module({
  imports: [InvoicesModule, KitchenModule],
  controllers: [PosDevicesController, SyncController],
  providers: [PosDevicesService, SyncService],
  exports: [PosDevicesService, SyncService],
})
export class OfflineSyncModule {}
