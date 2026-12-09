import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator.js';
import { AllowReadOnly } from '../entitlement/decorators/allow-read-only.decorator.js';
import { CreateLeadDto } from './dto/leads.dto.js';
import { LeadsService } from './leads.service.js';

@Public()
@AllowReadOnly()
@Controller('leads')
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || '0.0.0.0';
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateLeadDto, @Req() req: Request) {
    return this.leadsService.createLead(dto, this.extractIp(req));
  }
}
