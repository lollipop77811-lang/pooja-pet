import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequireAnyPermission } from '../auth/decorators/require-permission.decorator.js';
import {
  ListSyncReviewsQueryDto,
  ResolveSyncReviewDto,
  SyncBatchDto,
} from './dto/offline-sync.dto.js';
import { SyncService } from './sync.service.js';

@Controller('sync')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  @Post('batch')
  @HttpCode(HttpStatus.OK)
  @RequireAnyPermission('order.create', 'payment.collect', 'settings.manage')
  processBatch(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SyncBatchDto,
    @Req() req: Request,
  ) {
    return this.syncService.processBatch(user, dto, this.extractIp(req));
  }

  @Get('review')
  @RequireAnyPermission('report.view', 'settings.manage')
  listReviews(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSyncReviewsQueryDto,
  ) {
    return this.syncService.listReviews(user, query);
  }

  @Post('review/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @RequireAnyPermission('report.view', 'settings.manage')
  resolveReview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveSyncReviewDto,
    @Req() req: Request,
  ) {
    return this.syncService.resolveReview(user, id, dto, this.extractIp(req));
  }
}
