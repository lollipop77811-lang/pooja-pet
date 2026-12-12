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
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { AllowReadOnly } from '../entitlement/decorators/allow-read-only.decorator.js';
import {
  AnonymiseDinerDto,
  RequestClosureDto,
  UpdateRetentionSettingsDto,
} from './dto/privacy.dto.js';
import { PrivacyService } from './privacy.service.js';

@Controller('privacy')
export class PrivacyController {
  constructor(private readonly privacyService: PrivacyService) {}

  @Post('exports')
  @AllowReadOnly()
  @RequirePermission('settings.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  requestExport(@CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.privacyService.requestDataExport(user, req.ip || 'unknown');
  }

  @Get('exports')
  @RequirePermission('settings.manage')
  listExports(@CurrentUser() user: AuthenticatedUser) {
    return this.privacyService.listExports(user);
  }

  @Public()
  @AllowReadOnly()
  @Get('exports/:id/download')
  async downloadExport(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('token') token: string | undefined,
    @Req() req: Request & { user?: AuthenticatedUser },
    @Res() res: Response,
  ) {
    const { buffer, fileName } = await this.privacyService.getExportZipByToken(id, token, req.user);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Patch('retention-settings')
  @RequirePermission('settings.manage')
  updateRetentionSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateRetentionSettingsDto,
    @Req() req: Request,
  ) {
    return this.privacyService.updateRetentionSettings(user, dto, req.ip || 'unknown');
  }

  @Get('closure-request')
  @RequirePermission('settings.manage')
  getClosureStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.privacyService.getClosureStatus(user);
  }

  @Post('closure-request')
  @RequirePermission('settings.manage')
  requestClosure(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestClosureDto,
    @Req() req: Request,
  ) {
    return this.privacyService.requestClosure(user, dto, req.ip || 'unknown');
  }

  @Post('closure-request/cancel')
  @RequirePermission('settings.manage')
  @HttpCode(HttpStatus.OK)
  cancelClosure(@CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.privacyService.cancelClosure(user, req.ip || 'unknown');
  }

  @Post('diners/anonymise')
  @RequirePermission('settings.manage')
  @HttpCode(HttpStatus.OK)
  anonymiseDiner(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AnonymiseDinerDto,
    @Req() req: Request,
  ) {
    return this.privacyService.anonymiseDiner(user, dto, req.ip || 'unknown');
  }
}
