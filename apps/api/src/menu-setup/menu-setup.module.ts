import { Module } from '@nestjs/common';
import { CategoriesController } from './categories.controller.js';
import { MenuSetupService } from './menu-setup.service.js';
import { SalesChannelsController } from './sales-channels.controller.js';
import { TaxRulesController } from './tax-rules.controller.js';

@Module({
  controllers: [SalesChannelsController, TaxRulesController, CategoriesController],
  providers: [MenuSetupService],
  exports: [MenuSetupService],
})
export class MenuSetupModule {}
