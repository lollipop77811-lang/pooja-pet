import { Module } from '@nestjs/common';
import { AddonGroupsController } from './addon-groups.controller.js';
import { AddonGroupsService } from './addon-groups.service.js';
import { ItemsController } from './items.controller.js';
import { ItemsService } from './items.service.js';
import { MenuImportExportController } from './menu-import-export.controller.js';
import { MenuImportExportService } from './menu-import-export.service.js';
import { OutletAvailabilityController } from './outlet-availability.controller.js';
import { PosMenuController } from './pos-menu.controller.js';
import { PosMenuService } from './pos-menu.service.js';

@Module({
  controllers: [
    ItemsController,
    AddonGroupsController,
    OutletAvailabilityController,
    MenuImportExportController,
    PosMenuController,
  ],
  providers: [
    ItemsService,
    AddonGroupsService,
    MenuImportExportService,
    PosMenuService,
  ],
  exports: [
    ItemsService,
    AddonGroupsService,
    MenuImportExportService,
    PosMenuService,
  ],
})
export class MenuModule {}
