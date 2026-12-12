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
  Put,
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
import { RequireModule } from '../entitlement/decorators/require-module.decorator.js';
import {
  CreateIngredientDto,
  CreateIngredientUnitDto,
  ExportIngredientsQueryDto,
  ListIngredientsQueryDto,
  UpdateIngredientDto,
  UpsertIngredientOutletDto,
} from './dto/inventory.dto.js';
import {
  IngredientsService,
  type UploadedIngredientFile,
} from './ingredients.service.js';

@RequireModule('inventory')
@Controller('ingredients')
export class IngredientsController {
  constructor(private readonly ingredientsService: IngredientsService) {}

  @Get()
  @RequirePermission('stock.view', 'stock.manage')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListIngredientsQueryDto,
  ) {
    return this.ingredientsService.list(user, query);
  }

  @Get('import/template')
  @RequirePermission('stock.manage')
  async downloadTemplate(
    @Query() query: ExportIngredientsQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, fileName } =
      await this.ingredientsService.getImportTemplate(query.format ?? 'xlsx');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Post('import/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: spreadsheetFileFilter,
    }),
  )
  previewImport(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedIngredientFile,
  ) {
    return this.ingredientsService.previewImport(user, file);
  }

  @Post('import/:jobId/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  confirmImport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Req() req: Request,
  ) {
    return this.ingredientsService.confirmImport(user, jobId, this.extractIp(req));
  }

  @Get('export')
  @RequirePermission('stock.view', 'stock.manage')
  async exportIngredients(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExportIngredientsQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, fileName } =
      await this.ingredientsService.exportIngredients(user, query.format ?? 'xlsx');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateIngredientDto,
    @Req() req: Request,
  ) {
    return this.ingredientsService.create(user, dto, this.extractIp(req));
  }

  @Patch(':id')
  @RequirePermission('stock.manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateIngredientDto,
    @Req() req: Request,
  ) {
    return this.ingredientsService.update(user, id, dto, this.extractIp(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('stock.manage')
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.ingredientsService.archive(user, id, this.extractIp(req));
  }

  @Post(':id/units')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('stock.manage')
  addUnit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateIngredientUnitDto,
    @Req() req: Request,
  ) {
    return this.ingredientsService.addUnit(user, id, dto, this.extractIp(req));
  }

  @Put(':id/outlets/:outletId')
  @RequirePermission('stock.manage')
  upsertOutletConfig(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('outletId', ParseUUIDPipe) outletId: string,
    @Body() dto: UpsertIngredientOutletDto,
    @Req() req: Request,
  ) {
    return this.ingredientsService.upsertOutletConfig(
      user,
      id,
      outletId,
      dto,
      this.extractIp(req),
    );
  }

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip ?? '0.0.0.0';
  }
}
