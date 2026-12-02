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
  Req,
} from '@nestjs/common';
import type { SalesChannel } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import {
  RequireAnyPermission,
  RequirePermission,
} from '../auth/decorators/require-permission.decorator.js';
import { CreateSalesChannelDto, UpdateSalesChannelDto } from './dto/menu-setup.dto.js';
import { MenuSetupService } from './menu-setup.service.js';

@Controller('sales-channels')
export class SalesChannelsController {
  constructor(private readonly menuSetupService: MenuSetupService) {}

  @Get()
  @RequireAnyPermission('menu.edit', 'order.create')
  findAll(@CurrentUser() user: AuthenticatedUser): Promise<SalesChannel[]> {
    return this.menuSetupService.listSalesChannels(user);
  }

  @Post()
  @RequirePermission('menu.edit')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSalesChannelDto,
    @Req() req: Request,
  ): Promise<SalesChannel> {
    return this.menuSetupService.createSalesChannel(user, dto, this.extractIp(req));
  }

  @Patch(':id')
  @RequirePermission('menu.edit')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalesChannelDto,
    @Req() req: Request,
  ): Promise<SalesChannel> {
    return this.menuSetupService.updateSalesChannel(user, id, dto, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<SalesChannel> {
    return this.menuSetupService.archiveSalesChannel(user, id, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
