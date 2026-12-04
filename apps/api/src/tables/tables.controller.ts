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
import type { DiningArea, DiningTable } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import {
  CreateDiningAreaDto,
  CreateDiningTableDto,
  UpdateDiningAreaDto,
  UpdateDiningTableDto,
} from './dto/tables.dto.js';
import {
  type DiningTableWithArea,
  type TableStatusItem,
  TablesService,
} from './tables.service.js';

@Controller('outlets')
export class TablesController {
  constructor(private readonly tablesService: TablesService) {}

  @Get(':id/areas')
  @RequirePermission('order.create')
  listAreas(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DiningArea[]> {
    return this.tablesService.listAreas(user, id);
  }

  @Post(':id/areas')
  @RequirePermission('settings.manage')
  createArea(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateDiningAreaDto,
    @Req() req: Request,
  ): Promise<DiningArea> {
    return this.tablesService.createArea(user, id, dto, this.extractIp(req));
  }

  @Patch(':id/areas/:areaId')
  @RequirePermission('settings.manage')
  updateArea(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('areaId', ParseUUIDPipe) areaId: string,
    @Body() dto: UpdateDiningAreaDto,
    @Req() req: Request,
  ): Promise<DiningArea> {
    return this.tablesService.updateArea(user, id, areaId, dto, this.extractIp(req));
  }

  @Post(':id/areas/:areaId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  archiveArea(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('areaId', ParseUUIDPipe) areaId: string,
    @Req() req: Request,
  ): Promise<DiningArea> {
    return this.tablesService.archiveArea(user, id, areaId, this.extractIp(req));
  }

  @Get(':id/tables/status')
  @RequirePermission('order.create')
  getTableStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TableStatusItem[]> {
    return this.tablesService.getTableStatus(user, id);
  }

  @Get(':id/tables')
  @RequirePermission('order.create')
  listTables(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DiningTableWithArea[]> {
    return this.tablesService.listTables(user, id);
  }

  @Post(':id/tables')
  @RequirePermission('settings.manage')
  createTable(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateDiningTableDto,
    @Req() req: Request,
  ): Promise<DiningTable> {
    return this.tablesService.createTable(user, id, dto, this.extractIp(req));
  }

  @Patch(':id/tables/:tableId')
  @RequirePermission('settings.manage')
  updateTable(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tableId', ParseUUIDPipe) tableId: string,
    @Body() dto: UpdateDiningTableDto,
    @Req() req: Request,
  ): Promise<DiningTable> {
    return this.tablesService.updateTable(user, id, tableId, dto, this.extractIp(req));
  }

  @Post(':id/tables/:tableId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  archiveTable(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tableId', ParseUUIDPipe) tableId: string,
    @Req() req: Request,
  ): Promise<DiningTable> {
    return this.tablesService.archiveTable(user, id, tableId, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
