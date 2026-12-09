import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { OutboxEventStatus } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { RequireModule } from '../entitlement/decorators/require-module.decorator.js';
import {
  CreateAdjustmentDto,
  CreateOpeningStockDto,
  CreatePurchaseDto,
  CreateStockCountDto,
  CreateWastageDto,
  ListPurchasesQueryDto,
  ListStockMovementsQueryDto,
  StockQueryDto,
  UpdatePurchaseDto,
  UpdateStockCountDto,
} from './dto/inventory.dto.js';
import { StockOutboxService } from './stock-outbox.service.js';
import { StockService } from './stock.service.js';

@RequireModule('inventory')
@Controller()
export class StockController {
  constructor(
    private readonly stockService: StockService,
    private readonly stockOutboxService: StockOutboxService,
  ) {}

  @Get('purchases')
  @RequirePermission('stock.view', 'stock.manage')
  listPurchases(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListPurchasesQueryDto,
  ) {
    return this.stockService.listPurchases(user, query);
  }

  @Get('purchases/:id')
  @RequirePermission('stock.view', 'stock.manage')
  getPurchase(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stockService.getPurchase(user, id);
  }

  @Post('purchases')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  createPurchase(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePurchaseDto,
    @Req() req: Request,
  ) {
    return this.stockService.createPurchase(user, dto, this.extractIp(req));
  }

  @Patch('purchases/:id')
  @RequirePermission('stock.manage')
  updatePurchase(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePurchaseDto,
    @Req() req: Request,
  ) {
    return this.stockService.updatePurchase(user, id, dto, this.extractIp(req));
  }

  @Post('purchases/:id/post')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  postPurchase(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.stockService.postPurchase(user, id, this.extractIp(req));
  }

  @Post('purchases/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  cancelPurchase(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.stockService.cancelPurchase(user, id, this.extractIp(req));
  }

  @Post('stock/opening')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  recordOpeningStock(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOpeningStockDto,
    @Req() req: Request,
  ) {
    return this.stockService.recordOpeningStock(user, dto, this.extractIp(req));
  }

  @Get('stock')
  @RequirePermission('stock.view', 'stock.manage')
  getStock(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: StockQueryDto,
  ) {
    return this.stockService.getStockBalances(user, query.outletId);
  }

  @Post('stock/wastage')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  recordWastage(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWastageDto,
    @Req() req: Request,
  ) {
    return this.stockService.recordWastage(user, dto, this.extractIp(req));
  }

  @Post('stock/adjustments')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  recordAdjustment(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAdjustmentDto,
    @Req() req: Request,
  ) {
    return this.stockService.recordAdjustment(user, dto, this.extractIp(req));
  }

  @Get('stock/alerts')
  @RequirePermission('stock.view', 'stock.manage')
  getAlerts(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: StockQueryDto,
  ) {
    return this.stockService.getLowStockAlerts(user, query.outletId);
  }

  @Get('stock/notifications')
  @RequirePermission('stock.view', 'stock.manage')
  listNotifications(
    @CurrentUser() user: AuthenticatedUser,
    @Query('outletId') outletId?: string,
  ) {
    return this.stockService.listInAppNotifications(user, outletId);
  }

  @Get('stock/movements')
  @RequirePermission('stock.view', 'stock.manage')
  getMovements(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListStockMovementsQueryDto,
  ) {
    return this.stockService.getMovementsLedger(user, query);
  }

  @Get('stock/outbox')
  @RequirePermission('stock.manage')
  listOutboxEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: OutboxEventStatus,
  ) {
    return this.stockOutboxService.listOutboxEvents(user, status);
  }

  @Post('stock/outbox/:id/retry')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  retryOutboxEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stockOutboxService.retryOutboxEvent(user, id);
  }

  @Get('stock-counts')
  @RequirePermission('stock.view', 'stock.manage')
  listStockCounts(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: StockQueryDto,
  ) {
    return this.stockService.listStockCounts(user, query.outletId);
  }

  @Post('stock-counts')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  createStockCount(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateStockCountDto,
    @Req() req: Request,
  ) {
    return this.stockService.createStockCount(user, dto, this.extractIp(req));
  }

  @Patch('stock-counts/:id')
  @RequirePermission('stock.manage')
  updateStockCount(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStockCountDto,
  ) {
    return this.stockService.updateStockCount(user, id, dto);
  }

  @Post('stock-counts/:id/post')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  postStockCount(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.stockService.postStockCount(user, id, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip ?? '0.0.0.0';
  }
}
