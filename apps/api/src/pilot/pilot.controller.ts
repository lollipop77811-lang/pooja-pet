import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { AllowReadOnly } from '../entitlement/decorators/allow-read-only.decorator.js';
import { SubmitPilotFeedbackDto } from './dto/pilot.dto.js';
import { PilotService } from './pilot.service.js';

@Controller('pilot')
export class PilotController {
  constructor(private readonly pilotService: PilotService) {}

  @Public()
  @Get('whats-new')
  getWhatsNew() {
    return this.pilotService.getWhatsNew();
  }

  @Post('feedback')
  @AllowReadOnly()
  @HttpCode(HttpStatus.CREATED)
  submitFeedback(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SubmitPilotFeedbackDto,
    @Req() req: Request,
  ) {
    return this.pilotService.submitFeedback(user, dto, req.ip || 'unknown');
  }
}
