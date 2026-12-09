import { Body, Controller, Get, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { ApplySampleMenuDto, UpdateOnboardingDto } from './dto/onboarding.dto.js';
import { OnboardingService } from './onboarding.service.js';
import type {
  OnboardingChecklistResponse,
  OnboardingResponse,
} from './onboarding.types.js';

@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Get()
  @RequirePermission('settings.manage')
  getOnboarding(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<OnboardingResponse> {
    return this.onboardingService.getOnboarding(user, this.extractIp(req));
  }

  @Patch()
  @RequirePermission('settings.manage')
  updateOnboarding(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOnboardingDto,
    @Req() req: Request,
  ): Promise<OnboardingResponse> {
    return this.onboardingService.updateOnboarding(user, dto, this.extractIp(req));
  }

  @Post('sample-menu')
  @RequirePermission('settings.manage')
  applySampleMenu(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ApplySampleMenuDto,
    @Req() req: Request,
  ): Promise<{ createdItems: number }> {
    return this.onboardingService.applySampleMenu(user, dto, this.extractIp(req));
  }

  @Get('checklist')
  @RequirePermission('report.view')
  getChecklist(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<OnboardingChecklistResponse> {
    return this.onboardingService.getChecklist(user);
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
