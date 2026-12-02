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
import type { MenuCategory } from '@prisma/client';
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
  CreateCategoryDto,
  ReorderCategoriesDto,
  UpdateCategoryDto,
} from './dto/menu-setup.dto.js';
import { MenuSetupService } from './menu-setup.service.js';

@Controller('categories')
export class CategoriesController {
  constructor(private readonly menuSetupService: MenuSetupService) {}

  @Get()
  @RequireAnyPermission('menu.edit', 'order.create')
  findAll(@CurrentUser() user: AuthenticatedUser): Promise<MenuCategory[]> {
    return this.menuSetupService.listCategories(user);
  }

  @Post()
  @RequirePermission('menu.edit')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCategoryDto,
    @Req() req: Request,
  ): Promise<MenuCategory> {
    return this.menuSetupService.createCategory(user, dto, this.extractIp(req));
  }

  @Post('reorder')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  reorder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReorderCategoriesDto,
    @Req() req: Request,
  ): Promise<MenuCategory[]> {
    return this.menuSetupService.reorderCategories(user, dto, this.extractIp(req));
  }

  @Patch(':id')
  @RequirePermission('menu.edit')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
    @Req() req: Request,
  ): Promise<MenuCategory> {
    return this.menuSetupService.updateCategory(user, id, dto, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<MenuCategory> {
    return this.menuSetupService.archiveCategory(user, id, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
