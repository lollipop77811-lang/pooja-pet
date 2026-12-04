import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { ApprovalsService, type CreateApprovalResult } from './approvals.service.js';
import { CreateApprovalDto } from './dto/approvals.dto.js';

@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('order.create')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateApprovalDto,
    @Req() req: Request,
  ): Promise<CreateApprovalResult> {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return this.approvalsService.create(user, dto, ip);
  }
}
