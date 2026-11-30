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
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { CreateStaffDto, SetPinDto, UpdateStaffDto } from './dto/staff.dto.js';
import {
  type AssignableRoleResponse,
  type StaffMemberResponse,
  StaffService,
} from './staff.service.js';

@Controller('staff')
export class StaffController {
  constructor(private readonly staffService: StaffService) {}

  @Post()
  @RequirePermission('staff.manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateStaffDto,
    @Req() req: Request,
  ): Promise<StaffMemberResponse> {
    return this.staffService.create(user, dto, this.extractIp(req));
  }

  @Get('roles')
  @RequirePermission('staff.manage')
  findAssignableRoles(@CurrentUser() user: AuthenticatedUser): Promise<AssignableRoleResponse[]> {
    return this.staffService.findAssignableRoles(user);
  }

  @Get()
  @RequirePermission('staff.manage')
  findAll(@CurrentUser() user: AuthenticatedUser): Promise<StaffMemberResponse[]> {
    return this.staffService.findAll(user);
  }

  @Patch(':id')
  @RequirePermission('staff.manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffDto,
    @Req() req: Request,
  ): Promise<StaffMemberResponse> {
    return this.staffService.update(user, id, dto, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('staff.manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<StaffMemberResponse> {
    return this.staffService.archive(user, id, this.extractIp(req));
  }

  @Post(':id/pin')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('staff.manage')
  setPin(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetPinDto,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.staffService.setPin(user, id, dto, this.extractIp(req));
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
