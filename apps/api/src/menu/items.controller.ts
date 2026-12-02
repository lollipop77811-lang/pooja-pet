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
import {
  RequireAnyPermission,
  RequirePermission,
} from '../auth/decorators/require-permission.decorator.js';
import {
  CreateItemDto,
  ItemPricingQueryDto,
  ListItemsQueryDto,
  ReorderItemsDto,
  SetItemAddonGroupsDto,
  SetItemAvailabilityDto,
  UpdateItemDto,
} from './dto/items.dto.js';
import {
  ItemsService,
  type MenuItemResponse,
  type PaginatedItemsResponse,
} from './items.service.js';

@Controller('items')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Post()
  @RequirePermission('menu.edit')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateItemDto,
    @Query() pricingQuery: ItemPricingQueryDto,
    @Req() req: Request,
  ): Promise<MenuItemResponse> {
    return this.itemsService.create(user, dto, pricingQuery.inclusive, this.extractIp(req));
  }

  @Get()
  @RequireAnyPermission('menu.edit', 'order.create')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListItemsQueryDto,
  ): Promise<PaginatedItemsResponse> {
    return this.itemsService.findAll(user, query);
  }

  @Get(':id')
  @RequireAnyPermission('menu.edit', 'order.create')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() pricingQuery: ItemPricingQueryDto,
  ): Promise<MenuItemResponse> {
    return this.itemsService.findOne(user, id, pricingQuery.inclusive);
  }

  @Post('reorder')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  reorder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReorderItemsDto,
    @Query() pricingQuery: ItemPricingQueryDto,
    @Req() req: Request,
  ): Promise<MenuItemResponse[]> {
    return this.itemsService.reorder(user, dto, pricingQuery.inclusive, this.extractIp(req));
  }

  @Patch(':id')
  @RequirePermission('menu.edit')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateItemDto,
    @Query() pricingQuery: ItemPricingQueryDto,
    @Req() req: Request,
  ): Promise<MenuItemResponse> {
    return this.itemsService.update(user, id, dto, pricingQuery.inclusive, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() pricingQuery: ItemPricingQueryDto,
    @Req() req: Request,
  ): Promise<MenuItemResponse> {
    return this.itemsService.archive(user, id, pricingQuery.inclusive, this.extractIp(req));
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  restore(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() pricingQuery: ItemPricingQueryDto,
    @Req() req: Request,
  ): Promise<MenuItemResponse> {
    return this.itemsService.restore(user, id, pricingQuery.inclusive, this.extractIp(req));
  }

  @Put(':id/addon-groups')
  @RequirePermission('menu.edit')
  setAddonGroups(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetItemAddonGroupsDto,
    @Query() pricingQuery: ItemPricingQueryDto,
    @Req() req: Request,
  ): Promise<MenuItemResponse> {
    return this.itemsService.setAddonGroups(user, id, dto, pricingQuery.inclusive, this.extractIp(req));
  }

  @Put(':id/availability')
  @RequireAnyPermission('menu.edit', 'item.toggle')
  setAvailability(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetItemAvailabilityDto,
    @Req() req: Request,
  ): Promise<{ itemId: string; outletId: string; isAvailable: boolean }> {
    return this.itemsService.setAvailability(user, id, dto, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
