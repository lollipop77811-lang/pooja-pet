import { Controller, Get, HttpStatus, Query, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { MenuVersionResponse } from '@restaurant-saas/shared-types';
import type { Request, Response } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequireAnyPermission } from '../auth/decorators/require-permission.decorator.js';
import { MenuVersionQueryDto, PosMenuQueryDto } from './dto/pos-menu.dto.js';
import { PosMenuService } from './pos-menu.service.js';

@ApiTags('POS Menu')
@ApiBearerAuth()
@Controller('menu')
export class PosMenuController {
  constructor(private readonly posMenuService: PosMenuService) {}

  @Get('pos')
  @RequireAnyPermission('order.create', 'menu.edit', 'item.toggle', 'kitchen.update')
  @ApiOperation({
    summary: 'Fetch full POS menu snapshot for an outlet and sales channel',
  })
  @ApiHeader({
    name: 'If-None-Match',
    required: false,
    description: 'ETag from a previous GET /menu/pos response',
  })
  @ApiResponse({ status: 200, description: 'Full POS menu payload with ETag header' })
  @ApiResponse({ status: 304, description: 'Menu unchanged since ETag' })
  async getPosMenu(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PosMenuQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const ifNoneMatch = req.headers['if-none-match'];
    const result = await this.posMenuService.getPosMenu(
      user,
      query.outletId,
      query.channel,
      typeof ifNoneMatch === 'string' ? ifNoneMatch : undefined,
    );

    res.setHeader('ETag', result.etag);
    res.setHeader('Cache-Control', 'private, no-cache');

    if (result.notModified) {
      res.status(HttpStatus.NOT_MODIFIED).send();
      return;
    }

    res.status(HttpStatus.OK).json(result.payload);
  }

  @Get('version')
  @RequireAnyPermission('order.create', 'menu.edit', 'item.toggle', 'kitchen.update')
  @ApiOperation({
    summary: 'Poll current tenant menuVersion for cache invalidation',
  })
  @ApiResponse({ status: 200, description: 'Current menuVersion integer' })
  getMenuVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MenuVersionQueryDto,
  ): Promise<MenuVersionResponse> {
    return this.posMenuService.getMenuVersion(user, query.outletId);
  }
}
