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
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { RequireModule } from '../entitlement/decorators/require-module.decorator.js';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/inventory.dto.js';
import { SuppliersService } from './suppliers.service.js';

@RequireModule('inventory')
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  @RequirePermission('stock.view', 'stock.manage')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.suppliersService.list(user, includeArchived === 'true');
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSupplierDto,
    @Req() req: Request,
  ) {
    return this.suppliersService.create(user, dto, this.extractIp(req));
  }

  @Patch(':id')
  @RequirePermission('stock.manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSupplierDto,
    @Req() req: Request,
  ) {
    return this.suppliersService.update(user, id, dto, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.suppliersService.archive(user, id, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip ?? '0.0.0.0';
  }
}
