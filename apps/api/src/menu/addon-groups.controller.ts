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
  AddonGroupsService,
  type AddonGroupWithAddons,
} from './addon-groups.service.js';
import { CreateAddonGroupDto, UpdateAddonGroupDto } from './dto/addon-groups.dto.js';

@Controller('addon-groups')
export class AddonGroupsController {
  constructor(private readonly addonGroupsService: AddonGroupsService) {}

  @Get()
  @RequireAnyPermission('menu.edit', 'order.create')
  findAll(@CurrentUser() user: AuthenticatedUser): Promise<AddonGroupWithAddons[]> {
    return this.addonGroupsService.findAll(user);
  }

  @Post()
  @RequirePermission('menu.edit')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAddonGroupDto,
    @Req() req: Request,
  ): Promise<AddonGroupWithAddons> {
    return this.addonGroupsService.create(user, dto, this.extractIp(req));
  }

  @Patch(':id')
  @RequirePermission('menu.edit')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAddonGroupDto,
    @Req() req: Request,
  ): Promise<AddonGroupWithAddons> {
    return this.addonGroupsService.update(user, id, dto, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<AddonGroupWithAddons> {
    return this.addonGroupsService.archive(user, id, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
