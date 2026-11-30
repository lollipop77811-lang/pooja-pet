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
import type { Outlet } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { CreateOutletDto, UpdateOutletDto } from './dto/outlet.dto.js';
import { OutletsService } from './outlets.service.js';

@Controller('outlets')
export class OutletsController {
  constructor(private readonly outletsService: OutletsService) {}

  @Post()
  @RequirePermission('outlet.manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOutletDto,
    @Req() req: Request,
  ): Promise<Outlet> {
    return this.outletsService.create(user, dto, this.extractIp(req));
  }

  @Get()
  @RequirePermission('outlet.manage', 'staff.manage')
  findAll(@CurrentUser() user: AuthenticatedUser): Promise<Outlet[]> {
    return this.outletsService.findAll(user);
  }

  @Patch(':id')
  @RequirePermission('outlet.manage', 'staff.manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOutletDto,
    @Req() req: Request,
  ): Promise<Outlet> {
    return this.outletsService.update(user, id, dto, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('outlet.manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<Outlet> {
    return this.outletsService.archive(user, id, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
