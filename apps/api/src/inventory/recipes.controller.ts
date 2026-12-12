import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
  ConfirmRecipeImportQueryDto,
  CopyRecipeDto,
  ListRecipesQueryDto,
  RecipeImportFormatQueryDto,
  RecipeOutletQueryDto,
  UpsertRecipeDto,
} from './dto/recipes.dto.js';
import { RecipesService, type UploadedRecipeFile } from './recipes.service.js';

@RequireModule('inventory')
@Controller('recipes')
export class RecipesController {
  constructor(private readonly recipesService: RecipesService) {}

  @Get()
  @RequirePermission('menu.edit', 'stock.manage')
  listRecipes(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListRecipesQueryDto,
  ) {
    return this.recipesService.listRecipes(user, query);
  }

  @Get('import/template')
  @RequirePermission('menu.edit', 'stock.manage')
  async downloadTemplate(
    @Query() query: RecipeImportFormatQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, fileName } =
      await this.recipesService.getImportTemplate(query.format ?? 'xlsx');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Post('import/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit', 'stock.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: spreadsheetFileFilter,
    }),
  )
  previewImport(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedRecipeFile,
  ) {
    return this.recipesService.previewImport(user, file);
  }

  @Post('import/:jobId/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit', 'stock.manage')
  confirmImport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Query() query: ConfirmRecipeImportQueryDto,
    @Req() req: Request,
  ) {
    return this.recipesService.confirmImport(
      user,
      jobId,
      query.skipErrors === true,
      this.extractIp(req),
    );
  }

  @Post('copy')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('menu.edit', 'stock.manage')
  copyRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CopyRecipeDto,
    @Query() query: RecipeOutletQueryDto,
    @Req() req: Request,
  ) {
    return this.recipesService.copyVariantRecipe(
      user,
      dto,
      query.outletId,
      this.extractIp(req),
    );
  }

  @Get('variant/:variantId')
  @RequirePermission('menu.edit', 'stock.manage')
  getVariantRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Query() query: RecipeOutletQueryDto,
  ) {
    return this.recipesService.getVariantRecipe(user, variantId, query.outletId);
  }

  @Put('variant/:variantId')
  @RequirePermission('menu.edit', 'stock.manage')
  upsertVariantRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: UpsertRecipeDto,
    @Query() query: RecipeOutletQueryDto,
    @Req() req: Request,
  ) {
    return this.recipesService.upsertVariantRecipe(
      user,
      variantId,
      dto,
      query.outletId,
      this.extractIp(req),
    );
  }

  @Get('addon/:addonId')
  @RequirePermission('menu.edit', 'stock.manage')
  getAddonRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Param('addonId', ParseUUIDPipe) addonId: string,
    @Query() query: RecipeOutletQueryDto,
  ) {
    return this.recipesService.getAddonRecipe(user, addonId, query.outletId);
  }

  @Put('addon/:addonId')
  @RequirePermission('menu.edit', 'stock.manage')
  upsertAddonRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Param('addonId', ParseUUIDPipe) addonId: string,
    @Body() dto: UpsertRecipeDto,
    @Query() query: RecipeOutletQueryDto,
    @Req() req: Request,
  ) {
    return this.recipesService.upsertAddonRecipe(
      user,
      addonId,
      dto,
      query.outletId,
      this.extractIp(req),
    );
  }

  private extractIp(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
