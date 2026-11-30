import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Plan } from '@prisma/client';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator.js';
import { AdminService } from './admin.service.js';
import type {
  AdminLoginResponse,
  PaginatedAdminTenantsResponse,
} from './admin.types.js';
import { SuperAdminOnly } from './decorators/super-admin-only.decorator.js';
import { AdminLoginDto, GetAdminTenantsQueryDto } from './dto/admin.dto.js';
import { SuperAdminGuard } from './guards/super-admin.guard.js';

@Controller('admin')
@SuperAdminOnly()
@UseGuards(SuperAdminGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Post('auth/login')
  @Public()
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: AdminLoginDto, @Req() req: Request): Promise<AdminLoginResponse> {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return this.adminService.login(dto, ip);
  }

  @Get('tenants')
  listTenants(@Query() query: GetAdminTenantsQueryDto): Promise<PaginatedAdminTenantsResponse> {
    return this.adminService.listTenants(query);
  }

  @Get('plans')
  listPlans(): Promise<Plan[]> {
    return this.adminService.listPlans();
  }
}
