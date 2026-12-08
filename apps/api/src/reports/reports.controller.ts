import {
  Controller,
  Get,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { ExportReportQueryDto, ReportQueryDto } from './dto/reports.dto.js';
import { ReportsService } from './reports.service.js';
import type { ReportResult } from './reports.types.js';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get(':name')
  @RequirePermission('report.view', 'stock.view')
  getReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('name') name: string,
    @Query() query: ReportQueryDto,
  ): Promise<ReportResult> {
    return this.reportsService.runReport(user, name, {
      outletIds: query.outletIds,
      fromDate: query.fromDate,
      toDate: query.toDate,
      groupBy: query.groupBy,
      categoryId: query.categoryId,
      orderType: query.orderType,
    });
  }

  @Get(':name/export')
  @RequirePermission('report.view', 'stock.view')
  async exportReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('name') name: string,
    @Query() query: ExportReportQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, fileName } = await this.reportsService.exportReport(
      user,
      name,
      {
        outletIds: query.outletIds,
        fromDate: query.fromDate,
        toDate: query.toDate,
        groupBy: query.groupBy,
        categoryId: query.categoryId,
        orderType: query.orderType,
      },
      query.format,
    );

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }
}
