import {
  Body,
  Controller,
  Delete,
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
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Authenticated } from '../auth/decorators/authenticated.decorator.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { AttendanceService } from './attendance.service.js';
import {
  AttendanceSummaryQueryDto,
  ClockInDto,
  ClockOutDto,
  CorrectAttendanceDto,
  CreateHolidayDto,
  CreateLeaveRecordDto,
  CreateLeaveTypeDto,
  CreateManualAttendanceDto,
  CreateShiftDto,
  GetRosterQueryDto,
  ListAttendanceQueryDto,
  ListHolidaysQueryDto,
  ListLeavesQueryDto,
  OutletQueryDto,
  UpdateAttendanceSettingsDto,
  UpdateHolidayDto,
  UpdateLeaveTypeDto,
  UpdateShiftDto,
  UpsertRosterDto,
} from './dto/attendance.dto.js';

@Controller()
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  // ======================== SHIFTS ========================

  @Get('shifts')
  @RequirePermission('staff.manage')
  listShifts(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: OutletQueryDto,
  ) {
    return this.attendanceService.listShifts(user, query.outletId);
  }

  @Post('shifts')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('staff.manage')
  createShift(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateShiftDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.createShift(user, dto, this.extractIp(req));
  }

  @Patch('shifts/:id')
  @RequirePermission('staff.manage')
  updateShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateShiftDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.updateShift(user, id, dto, this.extractIp(req));
  }

  @Post('shifts/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('staff.manage')
  archiveShift(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.attendanceService.archiveShift(user, id, this.extractIp(req));
  }

  // ======================== ROSTER ========================

  @Get('roster')
  @RequirePermission('staff.manage')
  getRosterWeek(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: GetRosterQueryDto,
  ) {
    return this.attendanceService.getRosterWeek(user, query);
  }

  @Put('roster')
  @RequirePermission('staff.manage')
  upsertRoster(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertRosterDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.upsertRoster(user, dto, this.extractIp(req));
  }

  @Delete('roster/:id')
  @RequirePermission('staff.manage')
  deleteRoster(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.attendanceService.deleteRoster(user, id);
  }

  // ======================== CLOCK-IN / OUT (PIN TOKEN) ========================

  @Post('attendance/clock-in')
  @HttpCode(HttpStatus.CREATED)
  @Authenticated()
  clockIn(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ClockInDto,
  ) {
    return this.attendanceService.clockIn(user, dto);
  }

  @Post('attendance/clock-out')
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  clockOut(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ClockOutDto,
  ) {
    return this.attendanceService.clockOut(user, dto);
  }

  @Get('attendance/me')
  @Authenticated()
  getMyAttendance(@CurrentUser() user: AuthenticatedUser) {
    return this.attendanceService.getMyAttendance(user);
  }

  // ======================== CORRECTIONS & SUMMARY ========================

  @Get('attendance')
  @RequirePermission('staff.manage')
  listAttendance(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListAttendanceQueryDto,
  ) {
    return this.attendanceService.listAttendance(user, query);
  }

  @Post('attendance')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('staff.manage')
  createManualAttendance(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateManualAttendanceDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.createManualAttendance(
      user,
      dto,
      this.extractIp(req),
    );
  }

  @Get('attendance/settings')
  @RequirePermission('staff.manage')
  getSettings(@CurrentUser() user: AuthenticatedUser) {
    return this.attendanceService.getSettings(user);
  }

  @Patch('attendance/settings')
  @RequirePermission('staff.manage')
  updateSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateAttendanceSettingsDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.updateSettings(user, dto, this.extractIp(req));
  }

  @Get('attendance/summary')
  @RequirePermission('staff.manage', 'salary.view')
  getMonthlySummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AttendanceSummaryQueryDto,
  ) {
    return this.attendanceService.getMonthlySummary(user, query);
  }

  @Get('attendance/summary/export')
  @RequirePermission('staff.manage', 'salary.view')
  async exportMonthlySummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AttendanceSummaryQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, fileName } =
      await this.attendanceService.exportMonthlySummaryXlsx(user, query);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Patch('attendance/:id')
  @RequirePermission('staff.manage')
  correctAttendance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectAttendanceDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.correctAttendance(
      user,
      id,
      dto,
      this.extractIp(req),
    );
  }

  // ======================== LEAVE TYPES & LEAVES ========================

  @Get('leave-types')
  @RequirePermission('staff.manage')
  listLeaveTypes(@CurrentUser() user: AuthenticatedUser) {
    return this.attendanceService.listLeaveTypes(user);
  }

  @Post('leave-types')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('staff.manage')
  createLeaveType(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLeaveTypeDto,
  ) {
    return this.attendanceService.createLeaveType(user, dto);
  }

  @Patch('leave-types/:id')
  @RequirePermission('staff.manage')
  updateLeaveType(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeaveTypeDto,
  ) {
    return this.attendanceService.updateLeaveType(user, id, dto);
  }

  @Post('leave-types/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('staff.manage')
  archiveLeaveType(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.attendanceService.archiveLeaveType(user, id);
  }

  @Get('leaves')
  @RequirePermission('staff.manage')
  listLeaves(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListLeavesQueryDto,
  ) {
    return this.attendanceService.listLeaves(user, query);
  }

  @Post('leaves')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('staff.manage')
  createLeave(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLeaveRecordDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.createLeave(user, dto, this.extractIp(req));
  }

  @Delete('leaves/:id')
  @RequirePermission('staff.manage')
  deleteLeave(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.attendanceService.deleteLeave(user, id);
  }

  // ======================== HOLIDAYS ========================

  @Get('holidays')
  @RequirePermission('staff.manage')
  listHolidays(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListHolidaysQueryDto,
  ) {
    return this.attendanceService.listHolidays(user, query);
  }

  @Post('holidays')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('staff.manage')
  createHoliday(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateHolidayDto,
  ) {
    return this.attendanceService.createHoliday(user, dto);
  }

  @Patch('holidays/:id')
  @RequirePermission('staff.manage')
  updateHoliday(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHolidayDto,
  ) {
    return this.attendanceService.updateHoliday(user, id, dto);
  }

  @Delete('holidays/:id')
  @RequirePermission('staff.manage')
  deleteHoliday(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.attendanceService.deleteHoliday(user, id);
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
