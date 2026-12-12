import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { spreadsheetFileFilter } from '../security/security-headers.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import {
  ConfirmImportQueryDto,
  ExportFormatQueryDto,
} from './dto/import-export.dto.js';
import {
  type ConfirmImportResponse,
  MenuImportExportService,
  type PreviewImportResponse,
  type UploadedImportFile,
} from './menu-import-export.service.js';

const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

@Controller('menu')
export class MenuImportExportController {
  constructor(private readonly importExportService: MenuImportExportService) {}

  @Get('import/template')
  @RequirePermission('menu.edit')
  async downloadTemplate(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExportFormatQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const format = query.format ?? 'xlsx';
    const result = await this.importExportService.generateTemplate(user, format);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    res.send(result.buffer);
  }

  @Post('import/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMPORT_FILE_BYTES },
      fileFilter: spreadsheetFileFilter,
    }),
  )
  previewImport(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedImportFile,
  ): Promise<PreviewImportResponse> {
    return this.importExportService.previewImport(user, file);
  }

  @Post('import/:jobId/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit')
  confirmImport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Query() query: ConfirmImportQueryDto,
    @Req() req: Request,
  ): Promise<ConfirmImportResponse> {
    return this.importExportService.confirmImport(
      user,
      jobId,
      query.skipErrors === true,
      req.ip || req.socket?.remoteAddress || 'unknown',
    );
  }

  @Get('export')
  @RequirePermission('menu.edit')
  async exportMenu(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExportFormatQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const format = query.format ?? 'xlsx';
    const result = await this.importExportService.exportMenu(user, format);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    res.send(result.buffer);
  }
}
