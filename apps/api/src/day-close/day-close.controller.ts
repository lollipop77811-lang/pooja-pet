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
import type { CashMovement, DaySession } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import {
  type CurrentDaySessionResponse,
  DayCloseService,
  type PrintDayCloseResult,
} from './day-close.service.js';
import {
  CloseDaySessionDto,
  CreateCashMovementDto,
  CurrentDaySessionQueryDto,
  ListDaySessionsQueryDto,
  OpenDaySessionDto,
  ReopenDaySessionDto,
} from './dto/day-close.dto.js';

@Controller('day-sessions')
export class DayCloseController {
  constructor(private readonly dayCloseService: DayCloseService) {}

  @Post('open')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('payment.collect')
  openDay(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: OpenDaySessionDto,
    @Req() req: Request,
  ): Promise<DaySession> {
    return this.dayCloseService.openDay(user, dto, this.extractIp(req));
  }

  @Get('current')
  @RequirePermission('payment.collect', 'report.view')
  getCurrent(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CurrentDaySessionQueryDto,
  ): Promise<CurrentDaySessionResponse> {
    return this.dayCloseService.getCurrent(user, query.outletId);
  }

  @Post(':id/cash-movements')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('payment.collect')
  recordCashMovement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCashMovementDto,
    @Req() req: Request,
  ): Promise<CashMovement> {
    return this.dayCloseService.recordCashMovement(user, id, dto, this.extractIp(req));
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('payment.collect')
  closeDay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseDaySessionDto,
    @Req() req: Request,
  ): Promise<DaySession> {
    return this.dayCloseService.closeDay(user, id, dto, this.extractIp(req));
  }

  @Post(':id/reopen')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('payment.collect')
  reopenDay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReopenDaySessionDto,
    @Req() req: Request,
  ): Promise<DaySession> {
    return this.dayCloseService.reopenDay(user, id, dto, this.extractIp(req));
  }

  @Post(':id/print')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('payment.collect', 'report.view')
  printDayClose(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PrintDayCloseResult> {
    return this.dayCloseService.printDayClose(user, id);
  }

  @Get()
  @RequirePermission('payment.collect', 'report.view')
  listHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListDaySessionsQueryDto,
  ): Promise<DaySession[]> {
    return this.dayCloseService.listHistory(user, query);
  }

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
