import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { RequireModule } from '../entitlement/decorators/require-module.decorator.js';
import {
  CreateSalaryAdvanceDto,
  CreateSalarySheetDto,
  CreateSalaryStructureDto,
  ExportSalarySheetQueryDto,
  ListSalaryAdvancesQueryDto,
  ListSalarySheetsQueryDto,
  ListSalaryStructuresQueryDto,
  MarkSalaryLinePaidDto,
  ReopenSalarySheetDto,
  UpdateSalaryAdvanceDto,
  UpdateSalaryLineDto,
  UpdateSalaryStructureDto,
} from './dto/payroll.dto.js';
import { PayrollService } from './payroll.service.js';

@RequireModule('payroll')
@Controller()
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip ?? '0.0.0.0';
  }

  // ======================== SALARY STRUCTURES ========================

  @Get('salary-structures')
  @RequirePermission('salary.view')
  listSalaryStructures(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSalaryStructuresQueryDto,
  ) {
    return this.payrollService.listSalaryStructures(user, query);
  }

  @Post('salary-structures')
  @RequirePermission('salary.view')
  createSalaryStructure(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSalaryStructureDto,
    @Req() req: Request,
  ) {
    return this.payrollService.createSalaryStructure(
      user,
      dto,
      this.extractIp(req),
    );
  }

  @Patch('salary-structures/:id')
  @RequirePermission('salary.view')
  updateSalaryStructure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalaryStructureDto,
    @Req() req: Request,
  ) {
    return this.payrollService.updateSalaryStructure(
      user,
      id,
      dto,
      this.extractIp(req),
    );
  }

  @Delete('salary-structures/:id')
  @RequirePermission('salary.view')
  archiveSalaryStructure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.payrollService.archiveSalaryStructure(
      user,
      id,
      this.extractIp(req),
    );
  }

  // ======================== SALARY ADVANCES ========================

  @Get('salary-advances')
  @RequirePermission('salary.view')
  listSalaryAdvances(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSalaryAdvancesQueryDto,
  ) {
    return this.payrollService.listSalaryAdvances(user, query);
  }

  @Post('salary-advances')
  @RequirePermission('salary.view')
  createSalaryAdvance(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSalaryAdvanceDto,
    @Req() req: Request,
  ) {
    return this.payrollService.createSalaryAdvance(
      user,
      dto,
      this.extractIp(req),
    );
  }

  @Patch('salary-advances/:id')
  @RequirePermission('salary.view')
  updateSalaryAdvance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalaryAdvanceDto,
    @Req() req: Request,
  ) {
    return this.payrollService.updateSalaryAdvance(
      user,
      id,
      dto,
      this.extractIp(req),
    );
  }

  @Delete('salary-advances/:id')
  @RequirePermission('salary.view')
  archiveSalaryAdvance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.payrollService.archiveSalaryAdvance(
      user,
      id,
      this.extractIp(req),
    );
  }

  // ======================== SALARY SHEETS ========================

  @Get('salary-sheets')
  @RequirePermission('salary.view')
  listSalarySheets(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListSalarySheetsQueryDto,
  ) {
    return this.payrollService.listSalarySheets(user, query);
  }

  @Get('salary-sheets/:id')
  @RequirePermission('salary.view')
  getSalarySheet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payrollService.getSalarySheet(user, id);
  }

  @Post('salary-sheets')
  @RequirePermission('salary.view')
  createSalarySheet(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSalarySheetDto,
    @Req() req: Request,
  ) {
    return this.payrollService.createSalarySheet(
      user,
      dto,
      this.extractIp(req),
    );
  }

  @Patch('salary-sheets/:id/lines/:lineId')
  @RequirePermission('salary.view')
  updateSalaryLine(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: UpdateSalaryLineDto,
    @Req() req: Request,
  ) {
    return this.payrollService.updateSalaryLine(
      user,
      id,
      lineId,
      dto,
      this.extractIp(req),
    );
  }

  @Post('salary-sheets/:id/recalculate')
  @RequirePermission('salary.view')
  recalculateSalarySheet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.payrollService.recalculateSalarySheet(
      user,
      id,
      this.extractIp(req),
    );
  }

  @Post('salary-sheets/:id/finalize')
  @RequirePermission('salary.view')
  finalizeSalarySheet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.payrollService.finalizeSalarySheet(
      user,
      id,
      this.extractIp(req),
    );
  }

  @Post('salary-sheets/:id/reopen')
  @RequirePermission('salary.view')
  reopenSalarySheet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReopenSalarySheetDto,
    @Req() req: Request,
  ) {
    return this.payrollService.reopenSalarySheet(
      user,
      id,
      dto,
      this.extractIp(req),
    );
  }

  @Post('salary-sheets/:id/lines/:lineId/mark-paid')
  @RequirePermission('salary.view')
  markLinePaid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: MarkSalaryLinePaidDto,
    @Req() req: Request,
  ) {
    return this.payrollService.markLinePaid(
      user,
      id,
      lineId,
      dto,
      this.extractIp(req),
    );
  }

  @Get('salary-sheets/:id/export')
  @RequirePermission('salary.view')
  async exportSalarySheet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ExportSalarySheetQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, fileName } =
      await this.payrollService.exportSalarySheet(user, id, query.format);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Get('salary-sheets/:id/lines/:lineId/payslip')
  @RequirePermission('salary.view')
  async getPayslip(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, fileName } =
      await this.payrollService.generatePayslipPdf(user, id, lineId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }
}
