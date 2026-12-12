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
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { KotPrintStatus, KitchenStation } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { RequireModule } from '../entitlement/decorators/require-module.decorator.js';
import { PrintingService } from '../printing/printing.service.js';
import {
  CreateKitchenStationDto,
  KotVersionDto,
  ListKotsQueryDto,
  PutStationRoutesDto,
  SendKotDto,
  UpdateKitchenStationDto,
  UpdateKotStatusDto,
} from './dto/kitchen.dto.js';
import {
  KitchenService,
  type KotFeedItem,
  type KotWithDetails,
  type SendKotResponse,
  type StationRoutesResponse,
} from './kitchen.service.js';

@RequireModule('kds')
@Controller()
export class KitchenController {
  constructor(
    private readonly kitchenService: KitchenService,
    private readonly printingService: PrintingService,
  ) {}

  @Get('outlets/:id/stations')
  @RequirePermission('settings.manage', 'order.create', 'kitchen.update')
  listStations(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) outletId: string,
  ): Promise<KitchenStation[]> {
    return this.kitchenService.listStations(user, outletId);
  }

  @Post('outlets/:id/stations')
  @RequirePermission('settings.manage')
  createStation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) outletId: string,
    @Body() dto: CreateKitchenStationDto,
    @Req() req: Request,
  ): Promise<KitchenStation> {
    return this.kitchenService.createStation(user, outletId, dto, this.extractIp(req));
  }

  @Patch('outlets/:id/stations/:stationId')
  @RequirePermission('settings.manage')
  updateStation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) outletId: string,
    @Param('stationId', ParseUUIDPipe) stationId: string,
    @Body() dto: UpdateKitchenStationDto,
    @Req() req: Request,
  ): Promise<KitchenStation> {
    return this.kitchenService.updateStation(
      user,
      outletId,
      stationId,
      dto,
      this.extractIp(req),
    );
  }

  @Post('outlets/:id/stations/:stationId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  archiveStation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) outletId: string,
    @Param('stationId', ParseUUIDPipe) stationId: string,
    @Req() req: Request,
  ): Promise<KitchenStation> {
    return this.kitchenService.archiveStation(
      user,
      outletId,
      stationId,
      this.extractIp(req),
    );
  }

  @Get('outlets/:id/station-routes')
  @RequirePermission('settings.manage', 'order.create', 'kitchen.update')
  getStationRoutes(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) outletId: string,
  ): Promise<StationRoutesResponse> {
    return this.kitchenService.getStationRoutes(user, outletId);
  }

  @Put('outlets/:id/station-routes')
  @RequirePermission('settings.manage')
  putStationRoutes(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) outletId: string,
    @Body() dto: PutStationRoutesDto,
    @Req() req: Request,
  ): Promise<StationRoutesResponse> {
    return this.kitchenService.putStationRoutes(user, outletId, dto, this.extractIp(req));
  }

  @Post('orders/:id/send-kot')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create')
  sendKot(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) orderId: string,
    @Body() dto: SendKotDto,
    @Req() req: Request,
  ): Promise<SendKotResponse> {
    return this.kitchenService.sendKot(user, orderId, dto, this.extractIp(req));
  }

  @Get('kots')
  @RequirePermission('kitchen.update', 'order.create')
  listKots(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListKotsQueryDto,
  ): Promise<KotFeedItem[]> {
    return this.kitchenService.listKots(user, query);
  }

  @Post('kots/:id/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('kitchen.update')
  updateKotStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) kotId: string,
    @Body() dto: UpdateKotStatusDto,
    @Req() req: Request,
  ): Promise<KotWithDetails> {
    return this.kitchenService.updateKotStatus(user, kotId, dto, this.extractIp(req));
  }

  @Post('kots/:id/items/:kotItemId/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('kitchen.update')
  updateKotItemStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) kotId: string,
    @Param('kotItemId', ParseUUIDPipe) kotItemId: string,
    @Body() dto: UpdateKotStatusDto,
    @Req() req: Request,
  ): Promise<KotWithDetails> {
    return this.kitchenService.updateKotItemStatus(
      user,
      kotId,
      kotItemId,
      dto,
      this.extractIp(req),
    );
  }

  @Post('kots/:id/recall')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('kitchen.update')
  recallKot(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) kotId: string,
    @Body() dto: KotVersionDto,
    @Req() req: Request,
  ): Promise<KotWithDetails> {
    return this.kitchenService.recallKot(user, kotId, dto, this.extractIp(req));
  }

  @Post('kots/:id/acknowledge')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('kitchen.update')
  acknowledgeCancelKot(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) kotId: string,
    @Body() dto: KotVersionDto,
    @Req() req: Request,
  ): Promise<KotWithDetails> {
    return this.kitchenService.acknowledgeCancelKot(user, kotId, dto, this.extractIp(req));
  }

  @Post('kots/:id/reprint')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create', 'kitchen.update')
  reprintKot(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) kotId: string,
    @Req() req: Request,
  ): Promise<{ kotId: string; reprintCount: number; printStatus: KotPrintStatus; html?: string }> {
    return this.printingService.printKotReprint(user, kotId, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
