import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ImportJobStatus,
  type IngredientBaseUnit,
  type Prisma,
} from '@prisma/client';
import { type GstScheme, splitTax } from '@restaurant-saas/pricing';
import { parse as parseCsv } from 'csv-parse/sync';
import { Decimal } from 'decimal.js';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CopyRecipeDto,
  ListRecipesQueryDto,
  UpsertRecipeDto,
} from './dto/recipes.dto.js';
import {
  applyWastageBp,
  convertToBaseQty,
  costDecimal,
  formatQty,
  formatUnitCost,
  qtyDecimal,
  roundPaise,
} from './inventory-decimal.js';

export interface UploadedRecipeFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

export interface RecipeChannelPricingResponse {
  channelId: string | null;
  channelCode: string;
  channelName: string;
  sellingPricePaise: number;
  netSellingPricePaise: number;
  foodCostPercent: number | null;
}

export interface RecipeLineCostResponse {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: IngredientBaseUnit;
  qtyBase: string;
  wastageBp: number;
  effectiveQtyBase: string;
  avgCostPaise: string;
  lineCostPaise: number;
}

export interface RecipeItemResponse {
  targetType: 'VARIANT' | 'ADDON';
  targetId: string;
  variantId: string | null;
  addonId: string | null;
  categoryId: string | null;
  categoryName: string | null;
  itemId: string | null;
  itemName: string | null;
  name: string;
  hasRecipe: boolean;
  recipeId: string | null;
  notes: string | null;
  outletId: string | null;
  theoreticalCostPaise: number;
  defaultSellingPricePaise: number;
  defaultNetSellingPricePaise: number;
  defaultFoodCostPercent: number | null;
  channelPrices: RecipeChannelPricingResponse[];
  lines: RecipeLineCostResponse[];
}

export interface ParsedRecipeImportRow {
  rowNumber: number;
  targetType: 'VARIANT' | 'ADDON';
  targetId: string;
  categoryName: string;
  itemName: string;
  targetName: string;
  ingredientId: string;
  ingredientName: string;
  qtyBase: string;
  unitName: string;
  wastageBp: number;
}

interface OutletPricingContext {
  outletId: string | null;
  pricesIncludeGst: boolean;
  gstScheme: GstScheme;
}

@Injectable()
export class RecipesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async upsertVariantRecipe(
    user: AuthenticatedUser,
    variantId: string,
    dto: UpsertRecipeDto,
    outletId: string | undefined,
    ip: string,
  ): Promise<RecipeItemResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const variant = await tx.variant.findFirst({
        where: { id: variantId, tenantId: user.tenantId, archivedAt: null },
        select: { id: true, item: { select: { archivedAt: true } } },
      });
      if (!variant || variant.item.archivedAt !== null) {
        throw new NotFoundException('Variant not found');
      }

      const resolvedLines = await this.resolveAndValidateLines(tx, user.tenantId, dto.lines);
      const existing = await tx.recipe.findFirst({
        where: { tenantId: user.tenantId, variantId },
      });

      const recipeId = await this.saveRecipeLines(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        existingRecipeId: existing?.id ?? null,
        variantId,
        addonId: null,
        notes: dto.notes ?? null,
        lines: resolvedLines,
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'RECIPE_UPSERTED',
        entityType: 'recipe',
        entityId: recipeId,
        metadata: {
          targetType: 'VARIANT',
          variantId,
          lineCount: resolvedLines.length,
        },
        ip,
        tx,
      });

      return this.buildVariantRecipeResponse(tx, user, variantId, outletId);
    });
  }

  async upsertAddonRecipe(
    user: AuthenticatedUser,
    addonId: string,
    dto: UpsertRecipeDto,
    outletId: string | undefined,
    ip: string,
  ): Promise<RecipeItemResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const addon = await tx.addon.findFirst({
        where: { id: addonId, tenantId: user.tenantId, archivedAt: null },
        select: { id: true, group: { select: { archivedAt: true } } },
      });
      if (!addon || addon.group.archivedAt !== null) {
        throw new NotFoundException('Add-on not found');
      }

      const resolvedLines = await this.resolveAndValidateLines(tx, user.tenantId, dto.lines);
      const existing = await tx.recipe.findFirst({
        where: { tenantId: user.tenantId, addonId },
      });

      const recipeId = await this.saveRecipeLines(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        existingRecipeId: existing?.id ?? null,
        variantId: null,
        addonId,
        notes: dto.notes ?? null,
        lines: resolvedLines,
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'RECIPE_UPSERTED',
        entityType: 'recipe',
        entityId: recipeId,
        metadata: {
          targetType: 'ADDON',
          addonId,
          lineCount: resolvedLines.length,
        },
        ip,
        tx,
      });

      return this.buildAddonRecipeResponse(tx, user, addonId, outletId);
    });
  }

  async copyVariantRecipe(
    user: AuthenticatedUser,
    dto: CopyRecipeDto,
    outletId: string | undefined,
    ip: string,
  ): Promise<RecipeItemResponse> {
    if (dto.fromVariantId === dto.toVariantId) {
      throw new BadRequestException('Source and destination variants must be different');
    }

    let multiplierDec: Decimal;
    try {
      multiplierDec = new Decimal(dto.multiplier);
    } catch {
      throw new BadRequestException('Invalid multiplier');
    }
    if (!multiplierDec.isFinite() || multiplierDec.lte(0)) {
      throw new BadRequestException('multiplier must be > 0');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [fromVariant, toVariant] = await Promise.all([
        tx.variant.findFirst({
          where: { id: dto.fromVariantId, tenantId: user.tenantId, archivedAt: null },
          select: { id: true },
        }),
        tx.variant.findFirst({
          where: { id: dto.toVariantId, tenantId: user.tenantId, archivedAt: null },
          select: { id: true, item: { select: { archivedAt: true } } },
        }),
      ]);

      if (!fromVariant) {
        throw new NotFoundException('Source variant not found');
      }
      if (!toVariant || toVariant.item.archivedAt !== null) {
        throw new NotFoundException('Target variant not found');
      }

      const sourceRecipe = await tx.recipe.findFirst({
        where: { tenantId: user.tenantId, variantId: dto.fromVariantId },
        include: { lines: true },
      });
      if (!sourceRecipe || sourceRecipe.lines.length === 0) {
        throw new NotFoundException('Source variant does not have a recipe');
      }

      const scaledLines = sourceRecipe.lines.map((line) => {
        const scaled = new Decimal(line.qtyBase.toString())
          .times(multiplierDec)
          .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
        if (scaled.lte(0)) {
          throw new BadRequestException('Scaled quantity must be > 0');
        }
        return {
          ingredientId: line.ingredientId,
          qtyBase: formatQty(scaled),
          wastageBp: line.wastageBp,
        };
      });

      const existingTarget = await tx.recipe.findFirst({
        where: { tenantId: user.tenantId, variantId: dto.toVariantId },
      });

      const targetRecipeId = await this.saveRecipeLines(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        existingRecipeId: existingTarget?.id ?? null,
        variantId: dto.toVariantId,
        addonId: null,
        notes: sourceRecipe.notes,
        lines: scaledLines,
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'RECIPE_COPIED',
        entityType: 'recipe',
        entityId: targetRecipeId,
        metadata: {
          fromVariantId: dto.fromVariantId,
          toVariantId: dto.toVariantId,
          multiplier: multiplierDec.toString(),
          lineCount: scaledLines.length,
        },
        ip,
        tx,
      });

      return this.buildVariantRecipeResponse(tx, user, dto.toVariantId, outletId);
    });
  }

  async getVariantRecipe(
    user: AuthenticatedUser,
    variantId: string,
    outletId: string | undefined,
  ): Promise<RecipeItemResponse> {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      this.buildVariantRecipeResponse(tx, user, variantId, outletId),
    );
  }

  async getAddonRecipe(
    user: AuthenticatedUser,
    addonId: string,
    outletId: string | undefined,
  ): Promise<RecipeItemResponse> {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      this.buildAddonRecipeResponse(tx, user, addonId, outletId),
    );
  }

  async listRecipes(user: AuthenticatedUser, query: ListRecipesQueryDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outletCtx = await this.resolveOutletPricingContext(tx, user, query.outletId);

      const [variants, addons, channels, balances] = await Promise.all([
        tx.variant.findMany({
          where: {
            tenantId: user.tenantId,
            archivedAt: null,
            item: {
              archivedAt: null,
              ...(query.categoryId ? { categoryId: query.categoryId } : {}),
            },
          },
          include: {
            item: {
              include: {
                category: true,
                taxRule: true,
              },
            },
            channelPrices: true,
            recipes: {
              include: {
                lines: {
                  include: { ingredient: true },
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
          },
          orderBy: [{ item: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }],
        }),
        tx.addon.findMany({
          where: {
            tenantId: user.tenantId,
            archivedAt: null,
            group: {
              archivedAt: null,
              ...(query.categoryId
                ? {
                    itemAddonGroups: {
                      some: {
                        item: { categoryId: query.categoryId, archivedAt: null },
                      },
                    },
                  }
                : {}),
            },
          },
          include: {
            group: true,
            recipes: {
              include: {
                lines: {
                  include: { ingredient: true },
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
          },
          orderBy: [{ group: { name: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }],
        }),
        tx.salesChannel.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        }),
        outletCtx.outletId
          ? tx.stockBalance.findMany({
              where: { tenantId: user.tenantId, outletId: outletCtx.outletId },
              select: { ingredientId: true, avgCostPaise: true },
            })
          : Promise.resolve([]),
      ]);

      const avgCostMap = new Map<string, string>(
        balances.map((b) => [b.ingredientId, b.avgCostPaise.toString()]),
      );

      const allItems: RecipeItemResponse[] = [
        ...variants.map((v) => this.formatVariantRecipe(v, channels, avgCostMap, outletCtx)),
        ...addons.map((a) => this.formatAddonRecipe(a, avgCostMap, outletCtx)),
      ];

      const withRecipe = allItems.filter((i) => i.hasRecipe).length;
      const missingRecipe = allItems.length - withRecipe;

      const filtered =
        query.missing === true
          ? allItems.filter((i) => !i.hasRecipe)
          : query.missing === false
            ? allItems.filter((i) => i.hasRecipe)
            : allItems;

      return {
        outletId: outletCtx.outletId,
        items: filtered,
        summary: {
          total: allItems.length,
          withRecipe,
          missingRecipe,
        },
      };
    });
  }

  async getImportTemplate(format: 'xlsx' | 'csv' = 'xlsx'): Promise<{
    buffer: Buffer;
    contentType: string;
    fileName: string;
  }> {
    const headers = [
      'Category',
      'Item',
      'Variant (or Add-on)',
      'Ingredient',
      'Quantity',
      'Unit',
      'Wastage %',
    ];
    const example = ['Main Course', 'Paneer Tikka', 'Half', 'Paneer', '200', 'g', '5'];

    if (format === 'csv') {
      const csv = [headers, example].map((r) => r.join(',')).join('\r\n');
      return {
        buffer: Buffer.from(csv, 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        fileName: 'recipes-import-template.csv',
      };
    }

    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Recipes');
    sheet.addRow(headers);
    sheet.addRow(example);
    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'recipes-import-template.xlsx',
    };
  }

  async previewImport(user: AuthenticatedUser, file: UploadedRecipeFile) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Import file is required');
    }

    const matrix = await this.parseSpreadsheet(file);
    if (matrix.length < 2) {
      throw new BadRequestException(
        'Import file must contain a header row and at least one data row',
      );
    }

    const dataRows = matrix.slice(1).filter((r) => r.some((c) => c.trim() !== ''));
    if (dataRows.length === 0 || dataRows.length > 5000) {
      throw new BadRequestException('Import file must have between 1 and 5000 rows');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [variants, addons, ingredients] = await Promise.all([
        tx.variant.findMany({
          where: { tenantId: user.tenantId, archivedAt: null, item: { archivedAt: null } },
          include: { item: { include: { category: true } } },
        }),
        tx.addon.findMany({
          where: { tenantId: user.tenantId, archivedAt: null, group: { archivedAt: null } },
          include: { group: true },
        }),
        tx.ingredient.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          include: { units: true },
        }),
      ]);

      const variantByKey = new Map<string, (typeof variants)[number]>();
      for (const v of variants) {
        const key = `${v.item.category.name.trim().toLowerCase()}|${v.item.name.trim().toLowerCase()}|${v.name.trim().toLowerCase()}`;
        variantByKey.set(key, v);
      }

      const addonByGroupAndName = new Map<string, (typeof addons)[number]>();
      const addonByName = new Map<string, (typeof addons)[number]>();
      for (const a of addons) {
        addonByGroupAndName.set(
          `${a.group.name.trim().toLowerCase()}|${a.name.trim().toLowerCase()}`,
          a,
        );
        addonByName.set(a.name.trim().toLowerCase(), a);
      }

      const ingredientByName = new Map(
        ingredients.map((ing) => [ing.name.trim().toLowerCase(), ing]),
      );

      const errors: Array<{ row: number; message: string }> = [];
      const parsed: ParsedRecipeImportRow[] = [];

      for (let i = 0; i < dataRows.length; i += 1) {
        const rowNum = i + 2;
        const [
          rawCategory = '',
          rawItem = '',
          rawTarget = '',
          rawIngredient = '',
          rawQty = '',
          rawUnit = '',
          rawWastage = '',
        ] = dataRows[i];

        const categoryName = rawCategory.trim();
        const itemName = rawItem.trim();
        const targetName = rawTarget.trim();
        const ingredientName = rawIngredient.trim();
        const qtyStr = rawQty.trim();
        const unitName = rawUnit.trim();
        const wastageStr = rawWastage.trim();

        if (!targetName) {
          errors.push({ row: rowNum, message: 'Variant (or Add-on) is required' });
          continue;
        }
        if (!ingredientName) {
          errors.push({ row: rowNum, message: 'Ingredient is required' });
          continue;
        }
        if (!qtyStr) {
          errors.push({ row: rowNum, message: 'Quantity is required' });
          continue;
        }
        if (!unitName) {
          errors.push({ row: rowNum, message: 'Unit is required' });
          continue;
        }

        let targetType: 'VARIANT' | 'ADDON' | null = null;
        let targetId: string | null = null;

        const isAddonCategory =
          categoryName.toLowerCase() === 'add-on' ||
          categoryName.toLowerCase() === 'addon' ||
          categoryName === '';

        if (!isAddonCategory && itemName) {
          const vKey = `${categoryName.toLowerCase()}|${itemName.toLowerCase()}|${targetName.toLowerCase()}`;
          const v = variantByKey.get(vKey);
          if (v) {
            targetType = 'VARIANT';
            targetId = v.id;
          }
        }

        if (!targetId && isAddonCategory) {
          const addon = itemName
            ? addonByGroupAndName.get(`${itemName.toLowerCase()}|${targetName.toLowerCase()}`)
            : addonByName.get(targetName.toLowerCase());
          if (addon) {
            targetType = 'ADDON';
            targetId = addon.id;
          }
        }

        if (!targetId || !targetType) {
          errors.push({
            row: rowNum,
            message: `Variant or Add-on not found for Category="${categoryName}", Item="${itemName}", Target="${targetName}"`,
          });
          continue;
        }

        const ingredient = ingredientByName.get(ingredientName.toLowerCase());
        if (!ingredient) {
          errors.push({ row: rowNum, message: `Ingredient "${ingredientName}" not found` });
          continue;
        }

        const unit = ingredient.units.find(
          (u) => u.name.trim().toLowerCase() === unitName.toLowerCase(),
        );
        if (!unit) {
          errors.push({
            row: rowNum,
            message: `Unit "${unitName}" not found for ingredient "${ingredient.name}"`,
          });
          continue;
        }

        let qtyDec: Decimal;
        try {
          qtyDec = qtyDecimal(qtyStr);
        } catch {
          errors.push({ row: rowNum, message: `Invalid quantity "${qtyStr}"` });
          continue;
        }
        if (!qtyDec.isFinite() || qtyDec.lte(0)) {
          errors.push({ row: rowNum, message: 'Quantity must be > 0' });
          continue;
        }

        let wastageBp = 0;
        if (wastageStr !== '') {
          let wastagePctDec: Decimal;
          try {
            wastagePctDec = new Decimal(wastageStr);
          } catch {
            errors.push({ row: rowNum, message: `Invalid Wastage % "${wastageStr}"` });
            continue;
          }
          if (!wastagePctDec.isFinite() || wastagePctDec.lt(0) || wastagePctDec.gt(500)) {
            errors.push({
              row: rowNum,
              message: 'Wastage % must be between 0 and 500',
            });
            continue;
          }
          wastageBp = wastagePctDec.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
        }

        const qtyBase = formatQty(convertToBaseQty(qtyDec, unit.factor.toString()));

        parsed.push({
          rowNumber: rowNum,
          targetType,
          targetId,
          categoryName,
          itemName,
          targetName,
          ingredientId: ingredient.id,
          ingredientName: ingredient.name,
          qtyBase,
          unitName: unit.name,
          wastageBp,
        });
      }

      const summary = {
        totalRows: dataRows.length,
        validRows: parsed.length,
        errorCount: errors.length,
      };

      const job = await tx.importJob.create({
        data: {
          tenantId: user.tenantId,
          status: ImportJobStatus.PREVIEWED,
          fileName: file.originalname || 'recipes-import',
          summary: summary as unknown as Prisma.InputJsonValue,
          result: { rows: parsed, errors } as unknown as Prisma.InputJsonValue,
          createdBy: user.userId,
        },
      });

      return {
        jobId: job.id,
        summary,
        errors,
        previewRows: parsed.slice(0, 20),
      };
    });
  }

  async confirmImport(
    user: AuthenticatedUser,
    jobId: string,
    skipErrors: boolean,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const job = await tx.importJob.findFirst({
        where: { id: jobId, tenantId: user.tenantId },
      });
      if (!job) {
        throw new NotFoundException('Import job not found');
      }
      if (job.status === ImportJobStatus.CONFIRMED) {
        return { jobId: job.id, status: job.status, summary: job.summary };
      }

      const stored = job.result as unknown as {
        rows: ParsedRecipeImportRow[];
        errors: Array<{ row: number; message: string }>;
      };
      if (stored.errors.length > 0 && !skipErrors) {
        throw new BadRequestException('Cannot confirm import with validation errors');
      }

      // Group rows by target (VARIANT:<id> or ADDON:<id>), replace-by-ingredient
      const grouped = new Map<
        string,
        {
          targetType: 'VARIANT' | 'ADDON';
          targetId: string;
          byIngredient: Map<string, { ingredientId: string; qtyBase: string; wastageBp: number }>;
        }
      >();

      for (const r of stored.rows) {
        const key = `${r.targetType}:${r.targetId}`;
        let entry = grouped.get(key);
        if (!entry) {
          entry = {
            targetType: r.targetType,
            targetId: r.targetId,
            byIngredient: new Map(),
          };
          grouped.set(key, entry);
        }
        entry.byIngredient.set(r.ingredientId, {
          ingredientId: r.ingredientId,
          qtyBase: r.qtyBase,
          wastageBp: r.wastageBp,
        });
      }

      let recipesUpdated = 0;
      let linesWritten = 0;

      for (const entry of grouped.values()) {
        const existing = await tx.recipe.findFirst({
          where:
            entry.targetType === 'VARIANT'
              ? { tenantId: user.tenantId, variantId: entry.targetId }
              : { tenantId: user.tenantId, addonId: entry.targetId },
        });
        const lines = Array.from(entry.byIngredient.values());
        await this.saveRecipeLines(tx, {
          tenantId: user.tenantId,
          userId: user.userId,
          existingRecipeId: existing?.id ?? null,
          variantId: entry.targetType === 'VARIANT' ? entry.targetId : null,
          addonId: entry.targetType === 'ADDON' ? entry.targetId : null,
          notes: existing?.notes ?? null,
          lines,
        });
        recipesUpdated += 1;
        linesWritten += lines.length;
      }

      const finalSummary = {
        recipesUpdated,
        linesWritten,
        skippedErrors: stored.errors.length,
      };

      await tx.importJob.update({
        where: { id: job.id },
        data: {
          status: ImportJobStatus.CONFIRMED,
          summary: finalSummary as unknown as Prisma.InputJsonValue,
          confirmedAt: new Date(),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'RECIPES_IMPORTED',
        entityType: 'import_job',
        entityId: job.id,
        metadata: finalSummary,
        ip,
        tx,
      });

      return {
        jobId: job.id,
        status: ImportJobStatus.CONFIRMED,
        summary: finalSummary,
      };
    });
  }

  private async resolveAndValidateLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    lines: UpsertRecipeDto['lines'],
  ): Promise<Array<{ ingredientId: string; qtyBase: string; wastageBp: number }>> {
    if (lines.length === 0) {
      return [];
    }

    const ingredientIds = Array.from(new Set(lines.map((l) => l.ingredientId)));
    const ingredients = await tx.ingredient.findMany({
      where: { tenantId, id: { in: ingredientIds }, archivedAt: null },
      include: { units: true },
    });
    const ingredientMap = new Map(ingredients.map((i) => [i.id, i]));

    // Replace-by-ingredient: if duplicate ingredientId is sent, last entry wins
    const byIngredient = new Map<
      string,
      { ingredientId: string; qtyBase: string; wastageBp: number }
    >();

    for (const line of lines) {
      const ingredient = ingredientMap.get(line.ingredientId);
      if (!ingredient) {
        throw new NotFoundException(`Ingredient ${line.ingredientId} not found`);
      }

      const unit = ingredient.units.find((u) => u.id === line.unitId);
      if (!unit) {
        throw new NotFoundException(
          `Unit ${line.unitId} not found for ingredient ${ingredient.name}`,
        );
      }

      let qtyDec: Decimal;
      try {
        qtyDec = qtyDecimal(line.qty);
      } catch {
        throw new BadRequestException('Invalid line quantity');
      }
      if (!qtyDec.isFinite() || qtyDec.lte(0)) {
        throw new BadRequestException('Recipe line quantity must be > 0');
      }

      const qtyBase = formatQty(convertToBaseQty(qtyDec, unit.factor.toString()));
      byIngredient.set(line.ingredientId, {
        ingredientId: line.ingredientId,
        qtyBase,
        wastageBp: line.wastageBp ?? 0,
      });
    }

    return Array.from(byIngredient.values());
  }

  private async saveRecipeLines(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      userId: string;
      existingRecipeId: string | null;
      variantId: string | null;
      addonId: string | null;
      notes: string | null;
      lines: Array<{ ingredientId: string; qtyBase: string; wastageBp: number }>;
    },
  ): Promise<string> {
    let recipeId = params.existingRecipeId;

    if (recipeId) {
      await tx.recipe.update({
        where: { id: recipeId },
        data: { notes: params.notes, updatedBy: params.userId },
      });
      await tx.recipeLine.deleteMany({
        where: { tenantId: params.tenantId, recipeId },
      });
    } else {
      const created = await tx.recipe.create({
        data: {
          tenantId: params.tenantId,
          variantId: params.variantId,
          addonId: params.addonId,
          notes: params.notes,
          updatedBy: params.userId,
        },
      });
      recipeId = created.id;
    }

    if (params.lines.length > 0) {
      await tx.recipeLine.createMany({
        data: params.lines.map((l) => ({
          tenantId: params.tenantId,
          recipeId: recipeId as string,
          ingredientId: l.ingredientId,
          qtyBase: l.qtyBase,
          wastageBp: l.wastageBp,
        })),
      });
    }

    return recipeId;
  }

  private async resolveOutletPricingContext(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId?: string,
  ): Promise<OutletPricingContext> {
    let outlet: { id: string; settings: Prisma.JsonValue } | null = null;
    const requestedOutletId = outletId ?? user.outletId;

    if (requestedOutletId) {
      if (user.outletId && user.outletId !== requestedOutletId) {
        throw new ForbiddenException('Access denied to the requested outlet');
      }
      outlet = await tx.outlet.findFirst({
        where: { id: requestedOutletId, tenantId: user.tenantId, archivedAt: null },
        select: { id: true, settings: true },
      });
      if (!outlet) {
        throw new NotFoundException('Outlet not found');
      }
    } else {
      outlet = await tx.outlet.findFirst({
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true, settings: true },
      });
    }

    if (!outlet || typeof outlet.settings !== 'object' || outlet.settings === null) {
      return { outletId: outlet?.id ?? null, pricesIncludeGst: false, gstScheme: 'REGULAR' };
    }

    const settings = outlet.settings as Record<string, unknown>;
    const pricesIncludeGst =
      typeof settings.pricesIncludeGst === 'boolean'
        ? settings.pricesIncludeGst
        : typeof settings.taxInclusive === 'boolean'
          ? settings.taxInclusive
          : false;
    const gstScheme: GstScheme =
      settings.gstScheme === 'COMPOSITION' || settings.gstScheme === 'UNREGISTERED'
        ? settings.gstScheme
        : 'REGULAR';

    return { outletId: outlet.id, pricesIncludeGst, gstScheme };
  }

  private async buildVariantRecipeResponse(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    variantId: string,
    outletId: string | undefined,
  ): Promise<RecipeItemResponse> {
    const outletCtx = await this.resolveOutletPricingContext(tx, user, outletId);

    const [variant, channels, balances] = await Promise.all([
      tx.variant.findFirst({
        where: { id: variantId, tenantId: user.tenantId, archivedAt: null },
        include: {
          item: { include: { category: true, taxRule: true } },
          channelPrices: true,
          recipes: {
            include: {
              lines: { include: { ingredient: true }, orderBy: { createdAt: 'asc' } },
            },
          },
        },
      }),
      tx.salesChannel.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      outletCtx.outletId
        ? tx.stockBalance.findMany({
            where: { tenantId: user.tenantId, outletId: outletCtx.outletId },
            select: { ingredientId: true, avgCostPaise: true },
          })
        : Promise.resolve([]),
    ]);

    if (!variant || variant.item.archivedAt !== null) {
      throw new NotFoundException('Variant not found');
    }

    const avgCostMap = new Map<string, string>(
      balances.map((b) => [b.ingredientId, b.avgCostPaise.toString()]),
    );
    return this.formatVariantRecipe(variant, channels, avgCostMap, outletCtx);
  }

  private async buildAddonRecipeResponse(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    addonId: string,
    outletId: string | undefined,
  ): Promise<RecipeItemResponse> {
    const outletCtx = await this.resolveOutletPricingContext(tx, user, outletId);

    const [addon, balances] = await Promise.all([
      tx.addon.findFirst({
        where: { id: addonId, tenantId: user.tenantId, archivedAt: null },
        include: {
          group: true,
          recipes: {
            include: {
              lines: { include: { ingredient: true }, orderBy: { createdAt: 'asc' } },
            },
          },
        },
      }),
      outletCtx.outletId
        ? tx.stockBalance.findMany({
            where: { tenantId: user.tenantId, outletId: outletCtx.outletId },
            select: { ingredientId: true, avgCostPaise: true },
          })
        : Promise.resolve([]),
    ]);

    if (!addon || addon.group.archivedAt !== null) {
      throw new NotFoundException('Add-on not found');
    }

    const avgCostMap = new Map<string, string>(
      balances.map((b) => [b.ingredientId, b.avgCostPaise.toString()]),
    );
    return this.formatAddonRecipe(addon, avgCostMap, outletCtx);
  }

  private computeRecipeLinesAndCost(
    recipeLines: Array<{
      id: string;
      ingredientId: string;
      qtyBase: Prisma.Decimal;
      wastageBp: number;
      ingredient: { name: string; baseUnit: IngredientBaseUnit };
    }>,
    avgCostMap: Map<string, string>,
  ): { lines: RecipeLineCostResponse[]; theoreticalCostPaise: number } {
    let totalCostDecimal = new Decimal(0);
    const lines: RecipeLineCostResponse[] = recipeLines.map((line) => {
      const effectiveQty = applyWastageBp(line.qtyBase.toString(), line.wastageBp);
      const avgCostStr = avgCostMap.get(line.ingredientId) ?? '0.0000';
      const avgCost = costDecimal(avgCostStr);
      const lineCostDec = effectiveQty.times(avgCost);
      totalCostDecimal = totalCostDecimal.plus(lineCostDec);

      return {
        id: line.id,
        ingredientId: line.ingredientId,
        ingredientName: line.ingredient.name,
        baseUnit: line.ingredient.baseUnit,
        qtyBase: formatQty(line.qtyBase.toString()),
        wastageBp: line.wastageBp,
        effectiveQtyBase: formatQty(effectiveQty),
        avgCostPaise: formatUnitCost(avgCost),
        lineCostPaise: roundPaise(lineCostDec),
      };
    });

    return {
      lines,
      theoreticalCostPaise: roundPaise(totalCostDecimal),
    };
  }

  private computeFoodCostPercent(
    costPaise: number,
    netSellingPricePaise: number,
  ): number | null {
    if (netSellingPricePaise <= 0) {
      return null;
    }
    return new Decimal(costPaise)
      .div(netSellingPricePaise)
      .times(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toNumber();
  }

  private computeNetSellingPricePaise(
    sellingPricePaise: number,
    rateBp: number,
    outletCtx: OutletPricingContext,
  ): number {
    if (outletCtx.gstScheme !== 'REGULAR' || !outletCtx.pricesIncludeGst || rateBp === 0) {
      return sellingPricePaise;
    }
    return splitTax({
      amountPaise: sellingPricePaise,
      rateBp,
      inclusive: true,
    }).basePaise;
  }

  private formatVariantRecipe(
    variant: {
      id: string;
      name: string;
      pricePaise: number;
      item: {
        id: string;
        name: string;
        category: { id: string; name: string };
        taxRule: { rateBp: number };
      };
      channelPrices: Array<{ channelId: string; pricePaise: number }>;
      recipes: Array<{
        id: string;
        notes: string | null;
        lines: Array<{
          id: string;
          ingredientId: string;
          qtyBase: Prisma.Decimal;
          wastageBp: number;
          ingredient: { name: string; baseUnit: IngredientBaseUnit };
        }>;
      }>;
    },
    channels: Array<{ id: string; code: string; name: string }>,
    avgCostMap: Map<string, string>,
    outletCtx: OutletPricingContext,
  ): RecipeItemResponse {
    const recipe = variant.recipes[0] ?? null;
    const { lines, theoreticalCostPaise } = this.computeRecipeLinesAndCost(
      recipe?.lines ?? [],
      avgCostMap,
    );

    const rateBp = variant.item.taxRule.rateBp;
    const defaultNet = this.computeNetSellingPricePaise(variant.pricePaise, rateBp, outletCtx);
    const defaultFoodCostPercent = this.computeFoodCostPercent(theoreticalCostPaise, defaultNet);

    const overrideMap = new Map(variant.channelPrices.map((cp) => [cp.channelId, cp.pricePaise]));

    const channelPrices: RecipeChannelPricingResponse[] = [
      {
        channelId: null,
        channelCode: 'DEFAULT',
        channelName: 'Default',
        sellingPricePaise: variant.pricePaise,
        netSellingPricePaise: defaultNet,
        foodCostPercent: defaultFoodCostPercent,
      },
      ...channels.map((ch) => {
        const sellingPricePaise = overrideMap.get(ch.id) ?? variant.pricePaise;
        const netSellingPricePaise = this.computeNetSellingPricePaise(
          sellingPricePaise,
          rateBp,
          outletCtx,
        );
        return {
          channelId: ch.id,
          channelCode: ch.code,
          channelName: ch.name,
          sellingPricePaise,
          netSellingPricePaise,
          foodCostPercent: this.computeFoodCostPercent(theoreticalCostPaise, netSellingPricePaise),
        };
      }),
    ];

    return {
      targetType: 'VARIANT',
      targetId: variant.id,
      variantId: variant.id,
      addonId: null,
      categoryId: variant.item.category.id,
      categoryName: variant.item.category.name,
      itemId: variant.item.id,
      itemName: variant.item.name,
      name: variant.name,
      hasRecipe: Boolean(recipe && lines.length > 0),
      recipeId: recipe?.id ?? null,
      notes: recipe?.notes ?? null,
      outletId: outletCtx.outletId,
      theoreticalCostPaise,
      defaultSellingPricePaise: variant.pricePaise,
      defaultNetSellingPricePaise: defaultNet,
      defaultFoodCostPercent,
      channelPrices,
      lines,
    };
  }

  private formatAddonRecipe(
    addon: {
      id: string;
      name: string;
      pricePaise: number;
      group: { id: string; name: string };
      recipes: Array<{
        id: string;
        notes: string | null;
        lines: Array<{
          id: string;
          ingredientId: string;
          qtyBase: Prisma.Decimal;
          wastageBp: number;
          ingredient: { name: string; baseUnit: IngredientBaseUnit };
        }>;
      }>;
    },
    avgCostMap: Map<string, string>,
    outletCtx: OutletPricingContext,
  ): RecipeItemResponse {
    const recipe = addon.recipes[0] ?? null;
    const { lines, theoreticalCostPaise } = this.computeRecipeLinesAndCost(
      recipe?.lines ?? [],
      avgCostMap,
    );

    const foodCostPercent = this.computeFoodCostPercent(theoreticalCostPaise, addon.pricePaise);

    return {
      targetType: 'ADDON',
      targetId: addon.id,
      variantId: null,
      addonId: addon.id,
      categoryId: null,
      categoryName: 'Add-on',
      itemId: addon.group.id,
      itemName: addon.group.name,
      name: addon.name,
      hasRecipe: Boolean(recipe && lines.length > 0),
      recipeId: recipe?.id ?? null,
      notes: recipe?.notes ?? null,
      outletId: outletCtx.outletId,
      theoreticalCostPaise,
      defaultSellingPricePaise: addon.pricePaise,
      defaultNetSellingPricePaise: addon.pricePaise,
      defaultFoodCostPercent: foodCostPercent,
      channelPrices: [
        {
          channelId: null,
          channelCode: 'DEFAULT',
          channelName: 'Default',
          sellingPricePaise: addon.pricePaise,
          netSellingPricePaise: addon.pricePaise,
          foodCostPercent,
        },
      ],
      lines,
    };
  }

  private async parseSpreadsheet(file: UploadedRecipeFile): Promise<string[][]> {
    const lowerName = (file.originalname || '').toLowerCase();
    if (lowerName.endsWith('.csv') || file.mimetype === 'text/csv') {
      const records = parseCsv(file.buffer.toString('utf8'), {
        relax_column_count: true,
        skip_empty_lines: false,
      }) as string[][];
      return records.map((r) => r.map((c) => String(c ?? '')));
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new BadRequestException('Workbook contains no worksheets');
    }
    const matrix: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as ExcelJS.CellValue[]).slice(1);
      matrix.push(vals.map((v) => this.extractCellText(v)));
    });
    return matrix;
  }

  private extractCellText(cell: ExcelJS.CellValue): string {
    if (cell === null || cell === undefined) return '';
    if (typeof cell === 'string') return cell;
    if (typeof cell === 'number' || typeof cell === 'boolean') return String(cell);
    if (cell instanceof Date) return cell.toISOString().slice(0, 10);
    if (typeof cell === 'object') {
      if ('text' in cell && typeof cell.text === 'string') return cell.text;
      if ('result' in cell && cell.result !== undefined) {
        return typeof cell.result === 'string' || typeof cell.result === 'number'
          ? String(cell.result)
          : '';
      }
    }
    return '';
  }
}
