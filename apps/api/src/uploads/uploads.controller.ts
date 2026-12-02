import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { SignMenuImageDto } from './dto/uploads.dto.js';
import { type SignedUploadResponse, UploadsService } from './uploads.service.js';

@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Post('menu-image/sign')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  signMenuImage(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SignMenuImageDto,
    @Req() req: Request,
  ): Promise<SignedUploadResponse> {
    return this.uploadsService.signMenuImageUpload(
      user,
      dto,
      req.ip || req.socket?.remoteAddress || 'unknown',
    );
  }
}
