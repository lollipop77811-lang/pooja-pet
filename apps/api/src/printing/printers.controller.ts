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
import type { Printer, PrintJob } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import {
  CreatePrinterDto,
  SavePrinterDiagnosticsDto,
  UpdatePrinterDto,
} from './dto/printing.dto.js';
import { PrintingService } from './printing.service.js';

@Controller()
export class PrintersController {
  constructor(private readonly printingService: PrintingService) {}

  @Get('outlets/:id/printers')
  @RequirePermission('settings.manage', 'order.create', 'payment.collect')
  listPrinters(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Printer[]> {
    return this.printingService.listPrinters(user, id);
  }

  @Post('outlets/:id/printers')
  @RequirePermission('settings.manage')
  createPrinter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePrinterDto,
    @Req() req: Request,
  ): Promise<Printer> {
    return this.printingService.createPrinter(user, id, dto, this.extractIp(req));
  }

  @Patch('outlets/:id/printers/:printerId')
  @RequirePermission('settings.manage')
  updatePrinter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('printerId', ParseUUIDPipe) printerId: string,
    @Body() dto: UpdatePrinterDto,
    @Req() req: Request,
  ): Promise<Printer> {
    return this.printingService.updatePrinter(user, id, printerId, dto, this.extractIp(req));
  }

  @Post('outlets/:id/printers/:printerId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  archivePrinter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('printerId', ParseUUIDPipe) printerId: string,
    @Req() req: Request,
  ): Promise<Printer> {
    return this.printingService.archivePrinter(user, id, printerId, this.extractIp(req));
  }

  @Post('printers/:id/test')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  testPrint(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PrintJob> {
    return this.printingService.queueTestPrint(user, id);
  }

  @Post('printers/:id/diagnostics/test')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  diagnosticsTestPrint(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PrintJob> {
    return this.printingService.queueDiagnosticsTestPrint(user, id);
  }

  @Post('printers/:id/diagnostics')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.manage')
  saveDiagnostics(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SavePrinterDiagnosticsDto,
    @Req() req: Request,
  ): Promise<Printer> {
    return this.printingService.saveDiagnosticsResult(user, id, dto, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
