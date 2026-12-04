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
import type { CreditNote, Invoice } from '@prisma/client';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { PrintInvoiceDto } from '../printing/dto/printing.dto.js';
import {
  type PrintInvoiceResponse,
  PrintingService,
} from '../printing/printing.service.js';
import {
  CancelInvoiceDto,
  CreateCreditNoteDto,
  InvoicesSummaryQueryDto,
  ListInvoicesQueryDto,
} from './dto/invoices.dto.js';
import {
  InvoicesService,
  type InvoicesSummaryResult,
  type InvoiceWithDetails,
  type PaginatedInvoicesResult,
} from './invoices.service.js';

@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoicesService: InvoicesService,
    private readonly printingService: PrintingService,
  ) {}

  @Get()
  @RequirePermission('report.view', 'order.create')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListInvoicesQueryDto,
  ): Promise<PaginatedInvoicesResult> {
    return this.invoicesService.findAll(user, query);
  }

  @Get('summary')
  @RequirePermission('report.view', 'order.create')
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: InvoicesSummaryQueryDto,
  ): Promise<InvoicesSummaryResult> {
    return this.invoicesService.getSummary(user, query);
  }

  @Get(':id')
  @RequirePermission('report.view', 'order.create')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceWithDetails> {
    return this.invoicesService.findOne(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('bill.void')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelInvoiceDto,
    @Req() req: Request,
  ): Promise<{ invoice: Invoice; creditNote: CreditNote }> {
    return this.invoicesService.cancel(user, id, dto, this.extractIp(req));
  }

  @Post(':id/credit-notes')
  @RequirePermission('bill.void')
  createCreditNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCreditNoteDto,
    @Req() req: Request,
  ): Promise<CreditNote> {
    return this.invoicesService.createCreditNote(user, id, dto, this.extractIp(req));
  }

  @Post(':id/print')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('order.create', 'payment.collect')
  print(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PrintInvoiceDto,
    @Req() req: Request,
  ): Promise<PrintInvoiceResponse> {
    return this.printingService.printInvoice(user, id, dto, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
