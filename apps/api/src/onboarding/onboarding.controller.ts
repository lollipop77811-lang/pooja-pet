import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { UpdateOnboardingDto } from './dto/onboarding.dto.js';
import { OnboardingService } from './onboarding.service.js';
import type { OnboardingResponse } from './onboarding.types.js';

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

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
