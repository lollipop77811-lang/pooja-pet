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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { type Plan, SuperAdminRole } from '@prisma/client';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator.js';
import { SetPilotCohortDto } from '../pilot/dto/pilot.dto.js';
import { PilotService } from '../pilot/pilot.service.js';
import { PrivacyService } from '../privacy/privacy.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { AdminService } from './admin.service.js';
import type {
  AdminLoginResponse,
  PaginatedAdminTenantsResponse,
  RequestWithSuperAdmin,
} from './admin.types.js';
import { SuperAdminOnly } from './decorators/super-admin-only.decorator.js';
import { SuperAdminRoles } from './decorators/super-admin-roles.decorator.js';
import {
  AdminAuditLogsQueryDto,
  AdminChangePlanDto,
  AdminLeadsQueryDto,
  AdminLoginDto,
  ConfirmTotpEnrollDto,
  CreateAdminPlanDto,
  CreateFeatureFlagDto,
  ExtendTrialDto,
  GetAdminTenantsQueryDto,
  ImpersonateTenantDto,
  SuspendTenantDto,
  UpdateAdminPlanDto,
  UpdateLeadDto,
  VerifyTotpChallengeDto,
} from './dto/admin.dto.js';
import { SuperAdminGuard } from './guards/super-admin.guard.js';

@Controller('admin')
@SuperAdminOnly()
@UseGuards(SuperAdminGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly subscriptionsService: SubscriptionsService,
    private readonly privacyService: PrivacyService,
    private readonly pilotService: PilotService,
  ) {}

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  @Post('auth/login')
  @Public()
  @HttpCode(HttpStatus.OK)
  login(
    @Body() dto: AdminLoginDto,
    @Req() req: Request,
  ): Promise<AdminLoginResponse> {
    return this.adminService.login(dto, this.extractIp(req));
  }

  @Post('auth/totp/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  verifyTotp(
    @Body() dto: VerifyTotpChallengeDto,
    @Req() req: Request,
  ): Promise<AdminLoginResponse> {
    return this.adminService.verifyTotpChallenge(dto, this.extractIp(req));
  }

  @Post('auth/totp/enroll')
  enrollTotp(@Req() req: RequestWithSuperAdmin) {
    return this.adminService.enrollTotp(
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Post('auth/totp/confirm')
  confirmTotp(
    @Body() dto: ConfirmTotpEnrollDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.confirmTotp(
      req.superAdmin!.adminId,
      dto.code,
      this.extractIp(req),
    );
  }

  @Get('dashboard')
  getDashboard() {
    return this.adminService.getPlatformDashboard();
  }

  @Get('tenants')
  listTenants(
    @Query() query: GetAdminTenantsQueryDto,
  ): Promise<PaginatedAdminTenantsResponse> {
    return this.adminService.listTenants(query);
  }

  @Get('tenants/:id')
  getTenantDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getTenantDetail(id);
  }

  @Post('tenants/:id/reveal-contact')
  revealOwnerContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.revealOwnerContact(
      id,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Post('tenants/:id/extend-trial')
  extendTrial(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExtendTrialDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.extendTrial(
      id,
      dto,
      req.superAdmin!.adminId,
      req.superAdmin!.role,
      this.extractIp(req),
    );
  }

  @Post('tenants/:id/reset-otp-lockout')
  resetOtpLockout(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.resetOwnerOtpLockout(
      id,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Post('tenants/:id/impersonate')
  impersonateTenant(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImpersonateTenantDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.impersonateTenant(
      id,
      dto,
      req.superAdmin!,
      this.extractIp(req),
    );
  }

  @Post('tenants/:id/change-plan')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  changeTenantPlan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminChangePlanDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.changeTenantPlan(
      id,
      dto,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Post('tenants/:id/suspend')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  suspendTenant(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SuspendTenantDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.suspendTenant(
      id,
      dto,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Post('tenants/:id/unsuspend')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  unsuspendTenant(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.unsuspendTenant(
      id,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Get('plans')
  listPlans(): Promise<Plan[]> {
    return this.adminService.listPlans();
  }

  @Post('plans')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  createPlan(
    @Body() dto: CreateAdminPlanDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.createPlan(
      dto,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Patch('plans/:id')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  updatePlan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminPlanDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.updatePlan(
      id,
      dto,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Post('plans/:id/sync-razorpay')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  syncPlanToRazorpay(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithSuperAdmin,
  ): Promise<Plan> {
    const adminId = req.superAdmin?.adminId ?? 'unknown';
    return this.subscriptionsService.syncPlanToRazorpay(
      id,
      adminId,
      this.extractIp(req),
    );
  }

  @Get('feature-flags')
  listFeatureFlags() {
    return this.adminService.listFeatureFlags();
  }

  @Post('feature-flags')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  createFeatureFlag(
    @Body() dto: CreateFeatureFlagDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.createFeatureFlag(
      dto,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Delete('feature-flags/:id')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  deleteFeatureFlag(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.deleteFeatureFlag(
      id,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Get('audit-logs')
  listAuditLogs(@Query() query: AdminAuditLogsQueryDto) {
    return this.adminService.listAdminAuditLogs(query);
  }

  @Get('leads')
  listLeads(@Query() query: AdminLeadsQueryDto) {
    return this.adminService.listLeads(query);
  }

  @Patch('leads/:id')
  updateLead(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeadDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.adminService.updateLead(
      id,
      dto,
      req.superAdmin!.adminId,
      this.extractIp(req),
    );
  }

  @Get('closure-requests')
  listClosureRequests() {
    return this.adminService.listClosureRequests();
  }

  @Post('closure-requests/:id/confirm')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  confirmClosureRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.privacyService.confirmClosureByAdmin(
      req.superAdmin!.adminId,
      id,
      this.extractIp(req),
    );
  }

  @Patch('tenants/:id/pilot')
  setPilotCohort(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetPilotCohortDto,
    @Req() req: RequestWithSuperAdmin,
  ) {
    return this.pilotService.setPilotCohort(
      req.superAdmin!.adminId,
      id,
      dto.isPilot,
      this.extractIp(req),
    );
  }

  @Get('pilot/health')
  getPilotHealth() {
    return this.pilotService.getPilotHealth();
  }

  @Get('pilot/feedback')
  listPilotFeedback() {
    return this.pilotService.listFeedback();
  }

  @Post('pilot/send-weekly-report')
  @SuperAdminRoles(SuperAdminRole.ADMIN)
  sendWeeklyPilotReport() {
    return this.pilotService.sendWeeklyPilotReport();
  }
}
