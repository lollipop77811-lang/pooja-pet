import { Controller, Get, Query } from '@nestjs/common';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { AuditService, type PaginatedAuditLogsResponse } from './audit.service.js';
import { GetAuditLogsQueryDto } from './dto/audit.dto.js';

@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermission('settings.manage')
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: GetAuditLogsQueryDto,
  ): Promise<PaginatedAuditLogsResponse> {
    return this.auditService.findAll(user.tenantId, query);
  }
}
