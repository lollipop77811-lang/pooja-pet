import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Authenticated } from '../auth/decorators/authenticated.decorator.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { AllowReadOnly } from '../entitlement/decorators/allow-read-only.decorator.js';
import { CreateSupportTicketDto } from './dto/support.dto.js';
import { SupportService } from './support.service.js';

@Controller('support')
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Get('tickets')
  @Authenticated()
  listTickets(@CurrentUser() user: AuthenticatedUser) {
    return this.supportService.listTickets(user);
  }

  @Post('tickets')
  @Authenticated()
  @AllowReadOnly()
  createTicket(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSupportTicketDto,
    @Req() req: Request,
  ) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return this.supportService.createTicket(user, dto, ip);
  }
}
