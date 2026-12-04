import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { PrintDevice } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { CreatePairCodeDto, PairDeviceDto } from './dto/printing.dto.js';
import { PrintingService } from './printing.service.js';

@Controller()
export class PrintDevicesController {
  constructor(private readonly printingService: PrintingService) {}

  @Post('print-devices/pair-code')
  @RequirePermission('settings.manage')
  createPairCode(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePairCodeDto,
  ): Promise<{ code: string; expiresInSeconds: number }> {
    return this.printingService.createPairCode(user, dto);
  }

  @Post('print-devices/pair')
  @Public()
  @HttpCode(HttpStatus.OK)
  pair(
    @Body() dto: PairDeviceDto,
    @Req() req: Request,
  ): Promise<{ deviceId: string; outletId: string; name: string; token: string }> {
    return this.printingService.pairDevice(dto, this.extractIp(req));
  }

  @Get('outlets/:id/print-devices')
  @RequirePermission('settings.manage')
  listDevices(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PrintDevice[]> {
    return this.printingService.listDevices(user, id);
  }

  @Post('print-devices/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  revokeDevice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<PrintDevice> {
    return this.printingService.revokeDevice(user, id, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
