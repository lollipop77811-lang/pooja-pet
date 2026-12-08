import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { IngredientsController } from './ingredients.controller.js';
import { IngredientsService } from './ingredients.service.js';
import { RecipesController } from './recipes.controller.js';
import { RecipesService } from './recipes.service.js';
import { StockController } from './stock.controller.js';
import { StockOutboxService } from './stock-outbox.service.js';
import { StockService } from './stock.service.js';
import { SuppliersController } from './suppliers.controller.js';
import { SuppliersService } from './suppliers.service.js';

@Module({
  imports: [AuditModule],
  controllers: [
    IngredientsController,
    SuppliersController,
    StockController,
    RecipesController,
  ],
  providers: [
    IngredientsService,
    SuppliersService,
    StockService,
    StockOutboxService,
    RecipesService,
  ],
  exports: [
    IngredientsService,
    SuppliersService,
    StockService,
    StockOutboxService,
    RecipesService,
  ],
})
export class InventoryModule {}
