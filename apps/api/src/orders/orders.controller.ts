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
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import {
  AddOrderItemsDto,
  ApplyDiscountDto,
  CancelOrderDto,
  CreateOrderDto,
  CreatePaymentDto,
  ListOrdersQueryDto,
  OrderVersionDto,
  SettleOrderDto,
  UpdateOrderDto,
  UpdateOrderItemDto,
  UpdateServiceChargeDto,
  VoidOrderItemDto,
} from './dto/orders.dto.js';
import { OrdersService, type PosOrderWithDetails } from './orders.service.js';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @RequirePermission('order.create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrderDto,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.create(user, dto);
  }

  @Get()
  @RequirePermission('order.create')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListOrdersQueryDto,
  ): Promise<PosOrderWithDetails[]> {
    return this.ordersService.findAll(user, query);
  }

  @Get(':id')
  @RequirePermission('order.create')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.findOne(user, id);
  }

  @Post(':id/items')
  @RequirePermission('order.create')
  addItems(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddOrderItemsDto,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.addItems(user, id, dto);
  }

  @Patch(':id/items/:itemId')
  @RequirePermission('order.create')
  updateItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateOrderItemDto,
    @Req() req: Request,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.updateItem(user, id, itemId, dto, this.extractIp(req));
  }

  @Post(':id/hold')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create')
  hold(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OrderVersionDto,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.hold(user, id, dto);
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create')
  resume(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OrderVersionDto,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.resume(user, id, dto);
  }

  @Patch(':id')
  @RequirePermission('order.create')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrderDto,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.update(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelOrderDto,
    @Req() req: Request,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.cancel(user, id, dto, this.extractIp(req));
  }

  @Put(':id/discount')
  @RequirePermission('discount.apply')
  applyDiscount(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyDiscountDto,
    @Req() req: Request,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.applyDiscount(user, id, dto, this.extractIp(req));
  }

  @Post(':id/items/:itemId/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create')
  voidItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: VoidOrderItemDto,
    @Req() req: Request,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.voidItem(user, id, itemId, dto, this.extractIp(req));
  }

  @Put(':id/service-charge')
  @RequirePermission('payment.collect')
  updateServiceCharge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceChargeDto,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.updateServiceCharge(user, id, dto);
  }

  @Post(':id/bill')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create')
  bill(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OrderVersionDto,
    @Req() req: Request,
  ) {
    return this.ordersService.bill(user, id, dto, this.extractIp(req));
  }

  @Post(':id/payments')
  @RequirePermission('payment.collect')
  addPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePaymentDto,
    @Req() req: Request,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.addPayment(user, id, dto, this.extractIp(req));
  }

  @Post(':id/settle')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('payment.collect')
  settle(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SettleOrderDto,
    @Req() req: Request,
  ): Promise<PosOrderWithDetails> {
    return this.ordersService.settle(user, id, dto, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
