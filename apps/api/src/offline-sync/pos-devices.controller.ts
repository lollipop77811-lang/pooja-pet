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
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import {
  CreatePosPairCodeDto,
  PairPosDeviceDto,
  RegisterPosDeviceDto,
} from './dto/offline-sync.dto.js';
import { PosDevicesService } from './pos-devices.service.js';

@Controller()
export class PosDevicesController {
  constructor(private readonly posDevicesService: PosDevicesService) {}

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  @Post('pos-devices/register')
  @RequirePermission('settings.manage')
  register(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterPosDeviceDto,
    @Req() req: Request,
  ) {
    return this.posDevicesService.registerDevice(user, dto, this.extractIp(req));
  }

  @Post('pos-devices/pair-code')
  @RequirePermission('settings.manage')
  createPairCode(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePosPairCodeDto,
  ) {
    return this.posDevicesService.createPairCode(user, dto);
  }

  @Post('pos-devices/pair')
  @Public()
  @HttpCode(HttpStatus.OK)
  pair(@Body() dto: PairPosDeviceDto, @Req() req: Request) {
    return this.posDevicesService.pairDevice(dto, this.extractIp(req));
  }

  @Get('outlets/:id/pos-devices')
  @RequirePermission('settings.manage')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.posDevicesService.listDevices(user, id);
  }

  @Post('pos-devices/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.posDevicesService.revokeDevice(user, id, this.extractIp(req));
  }
}
