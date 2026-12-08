import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ImportJobStatus,
  IngredientBaseUnit,
  type Ingredient,
  type IngredientOutlet,
  type IngredientUnit,
  type Prisma,
} from '@prisma/client';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateIngredientDto,
  CreateIngredientUnitDto,
  ListIngredientsQueryDto,
  UpdateIngredientDto,
  UpsertIngredientOutletDto,
} from './dto/inventory.dto.js';
import {
  formatQty,
  getDefaultUnitsForBaseUnit,
  qtyDecimal,
} from './inventory-decimal.js';

export interface UploadedIngredientFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface ParsedIngredientImportRow {
  rowNumber: number;
  name: string;
  sku: string | null;
  baseUnit: IngredientBaseUnit;
  category: string;
  extraUnitName: string | null;
  extraUnitFactor: string | null;
}

@Injectable()
export class IngredientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list(user: AuthenticatedUser, query: ListIngredientsQueryDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const search = query.search?.trim();
      return tx.ingredient.findMany({
        where: {
          tenantId: user.tenantId,
          ...(query.includeArchived ? {} : { archivedAt: null }),
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: 'insensitive' } },
                  { sku: { contains: search, mode: 'insensitive' } },
                  { category: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: {
          units: { orderBy: { factor: 'asc' } },
          outletConfigs: true,
        },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      });
    });
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateIngredientDto,
    ip: string,
  ): Promise<Ingredient & { units: IngredientUnit[] }> {
    const name = dto.name.trim();
    const category = dto.category.trim();
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.ingredient.findUnique({
        where: { tenantId_name: { tenantId: user.tenantId, name } },
      });
      if (existing) {
        throw new ConflictException(`Ingredient "${name}" already exists`);
      }

      const defaultUnits = getDefaultUnitsForBaseUnit(dto.baseUnit);
      const created = await tx.ingredient.create({
        data: {
          tenantId: user.tenantId,
          name,
          sku: dto.sku?.trim() || null,
          baseUnit: dto.baseUnit,
          category,
          isActive: dto.isActive ?? true,
          units: {
            create: defaultUnits.map((u) => ({
              name: u.name,
              factor: u.factor,
            })),
          },
        },
        include: { units: { orderBy: { factor: 'asc' } } },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'INGREDIENT_CREATED',
        entityType: 'ingredient',
        entityId: created.id,
        metadata: { name: created.name, baseUnit: created.baseUnit },
        ip,
        tx,
      });

      return created;
    });
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateIngredientDto,
    ip: string,
  ): Promise<Ingredient> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.ingredient.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Ingredient not found');
      }

      const nextName = dto.name?.trim();
      if (nextName && nextName !== existing.name) {
        const dup = await tx.ingredient.findUnique({
          where: { tenantId_name: { tenantId: user.tenantId, name: nextName } },
        });
        if (dup) {
          throw new ConflictException(`Ingredient "${nextName}" already exists`);
        }
      }

      const updated = await tx.ingredient.update({
        where: { id },
        data: {
          ...(nextName ? { name: nextName } : {}),
          ...(dto.sku !== undefined ? { sku: dto.sku?.trim() || null } : {}),
          ...(dto.category ? { category: dto.category.trim() } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'INGREDIENT_UPDATED',
        entityType: 'ingredient',
        entityId: updated.id,
        metadata: { name: updated.name },
        ip,
        tx,
      });

      return updated;
    });
  }

  async archive(user: AuthenticatedUser, id: string, ip: string): Promise<Ingredient> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.ingredient.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Ingredient not found');
      }

      const archived = await tx.ingredient.update({
        where: { id },
        data: { archivedAt: new Date(), isActive: false },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'INGREDIENT_ARCHIVED',
        entityType: 'ingredient',
        entityId: archived.id,
        metadata: { name: archived.name },
        ip,
        tx,
      });

      return archived;
    });
  }

  async addUnit(
    user: AuthenticatedUser,
    ingredientId: string,
    dto: CreateIngredientUnitDto,
    ip: string,
  ): Promise<IngredientUnit> {
    const factorDec = qtyDecimal(dto.factor);
    if (factorDec.lte(0)) {
      throw new BadRequestException('Conversion factor must be greater than 0');
    }

    const unitName = dto.name.trim();
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const ingredient = await tx.ingredient.findFirst({
        where: { id: ingredientId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!ingredient) {
        throw new NotFoundException('Ingredient not found');
      }

      const dup = await tx.ingredientUnit.findUnique({
        where: {
          tenantId_ingredientId_name: {
            tenantId: user.tenantId,
            ingredientId,
            name: unitName,
          },
        },
      });
      if (dup) {
        throw new ConflictException(`Unit "${unitName}" already exists for this ingredient`);
      }

      const unit = await tx.ingredientUnit.create({
        data: {
          tenantId: user.tenantId,
          ingredientId,
          name: unitName,
          factor: formatQty(factorDec),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'INGREDIENT_UNIT_ADDED',
        entityType: 'ingredient_unit',
        entityId: unit.id,
        metadata: { ingredientId, name: unit.name, factor: formatQty(factorDec) },
        ip,
        tx,
      });

      return unit;
    });
  }

  async upsertOutletConfig(
    user: AuthenticatedUser,
    ingredientId: string,
    outletId: string,
    dto: UpsertIngredientOutletDto,
    ip: string,
  ): Promise<IngredientOutlet> {
    const reorderDec = qtyDecimal(dto.reorderLevel);
    if (reorderDec.lt(0)) {
      throw new BadRequestException('reorderLevel cannot be negative');
    }
    const parDec =
      dto.parLevel !== undefined && dto.parLevel !== null
        ? qtyDecimal(dto.parLevel)
        : null;
    if (parDec && parDec.lt(0)) {
      throw new BadRequestException('parLevel cannot be negative');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [ingredient, outlet] = await Promise.all([
        tx.ingredient.findFirst({
          where: { id: ingredientId, tenantId: user.tenantId, archivedAt: null },
        }),
        tx.outlet.findFirst({
          where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
        }),
      ]);
      if (!ingredient) throw new NotFoundException('Ingredient not found');
      if (!outlet) throw new NotFoundException('Outlet not found');

      const canAccessAll =
        user.role === 'Owner' || user.permissions.includes('outlet.manage');
      if (!canAccessAll) {
        const assignment = await tx.userOutlet.findUnique({
          where: { userId_outletId: { userId: user.userId, outletId } },
        });
        if (!assignment) {
          throw new ForbiddenException('You are not assigned to this outlet');
        }
      }

      const config = await tx.ingredientOutlet.upsert({
        where: {
          tenantId_outletId_ingredientId: {
            tenantId: user.tenantId,
            outletId,
            ingredientId,
          },
        },
        update: {
          reorderLevel: formatQty(reorderDec),
          ...(dto.parLevel !== undefined
            ? { parLevel: parDec ? formatQty(parDec) : null }
            : {}),
          ...(dto.isTracked !== undefined ? { isTracked: dto.isTracked } : {}),
        },
        create: {
          tenantId: user.tenantId,
          outletId,
          ingredientId,
          reorderLevel: formatQty(reorderDec),
          parLevel: parDec ? formatQty(parDec) : null,
          isTracked: dto.isTracked ?? true,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'INGREDIENT_OUTLET_UPDATED',
        entityType: 'ingredient_outlet',
        entityId: config.id,
        metadata: { ingredientId, outletId, reorderLevel: formatQty(reorderDec) },
        ip,
        tx,
      });

      return config;
    });
  }

  async getImportTemplate(format: 'xlsx' | 'csv' = 'xlsx'): Promise<{
    buffer: Buffer;
    contentType: string;
    fileName: string;
  }> {
    const headers = ['Name', 'SKU', 'Base Unit (G|ML|PC)', 'Category', 'Extra Unit Name', 'Extra Unit Factor'];
    const example = ['Paneer', 'ING-PAN', 'G', 'Dairy', 'box', '5000'];

    if (format === 'csv') {
      const csv = [headers, example].map((r) => r.join(',')).join('\r\n');
      return {
        buffer: Buffer.from(csv, 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        fileName: 'ingredients-import-template.csv',
      };
    }

    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Ingredients');
    sheet.addRow(headers);
    sheet.addRow(example);
    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'ingredients-import-template.xlsx',
    };
  }

  async previewImport(user: AuthenticatedUser, file: UploadedIngredientFile) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Import file is required');
    }
    const matrix = await this.parseSpreadsheet(file);
    if (matrix.length < 2) {
      throw new BadRequestException('Import file must contain a header row and at least one data row');
    }

    const dataRows = matrix.slice(1).filter((r) => r.some((c) => c.trim() !== ''));
    if (dataRows.length === 0 || dataRows.length > 2000) {
      throw new BadRequestException('Import file must have between 1 and 2000 rows');
    }

    const errors: Array<{ row: number; message: string }> = [];
    const parsed: ParsedIngredientImportRow[] = [];

    for (let i = 0; i < dataRows.length; i += 1) {
      const rowNum = i + 2;
      const [rawName = '', rawSku = '', rawBase = '', rawCat = '', rawUnit = '', rawFactor = ''] =
        dataRows[i];
      const name = rawName.trim();
      const baseUpper = rawBase.trim().toUpperCase();
      const category = rawCat.trim() || 'General';

      if (!name) {
        errors.push({ row: rowNum, message: 'Name is required' });
        continue;
      }
      if (baseUpper !== 'G' && baseUpper !== 'ML' && baseUpper !== 'PC') {
        errors.push({ row: rowNum, message: `Invalid base unit "${rawBase}" (must be G, ML, or PC)` });
        continue;
      }
      let extraUnitName: string | null = null;
      let extraUnitFactor: string | null = null;
      if (rawUnit.trim()) {
        try {
          const factorDec = qtyDecimal(rawFactor.trim() || '0');
          if (factorDec.lte(0)) {
            errors.push({ row: rowNum, message: 'Extra unit factor must be > 0' });
            continue;
          }
          extraUnitName = rawUnit.trim();
          extraUnitFactor = formatQty(factorDec);
        } catch {
          errors.push({ row: rowNum, message: `Invalid extra unit factor "${rawFactor}"` });
          continue;
        }
      }

      parsed.push({
        rowNumber: rowNum,
        name,
        sku: rawSku.trim() || null,
        baseUnit: baseUpper as IngredientBaseUnit,
        category,
        extraUnitName,
        extraUnitFactor,
      });
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const summary = {
        totalRows: dataRows.length,
        validRows: parsed.length,
        errorCount: errors.length,
      };
      const job = await tx.importJob.create({
        data: {
          tenantId: user.tenantId,
          status: ImportJobStatus.PREVIEWED,
          fileName: file.originalname || 'ingredients-import',
          summary: summary as unknown as Prisma.InputJsonValue,
          result: { rows: parsed, errors } as unknown as Prisma.InputJsonValue,
          createdBy: user.userId,
        },
      });
      return { jobId: job.id, summary, errors, previewRows: parsed.slice(0, 20) };
    });
  }

  async confirmImport(user: AuthenticatedUser, jobId: string, ip: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const job = await tx.importJob.findFirst({
        where: { id: jobId, tenantId: user.tenantId },
      });
      if (!job) throw new NotFoundException('Import job not found');
      if (job.status === ImportJobStatus.CONFIRMED) {
        return { jobId: job.id, status: job.status, summary: job.summary };
      }

      const stored = job.result as unknown as {
        rows: ParsedIngredientImportRow[];
        errors: Array<{ row: number; message: string }>;
      };
      if (stored.errors.length > 0) {
        throw new BadRequestException('Cannot confirm import with validation errors');
      }

      let createdCount = 0;
      let updatedCount = 0;
      for (const r of stored.rows) {
        const existing = await tx.ingredient.findUnique({
          where: { tenantId_name: { tenantId: user.tenantId, name: r.name } },
        });
        let ingredientId: string;
        if (!existing) {
          const defaultUnits = getDefaultUnitsForBaseUnit(r.baseUnit);
          const created = await tx.ingredient.create({
            data: {
              tenantId: user.tenantId,
              name: r.name,
              sku: r.sku,
              baseUnit: r.baseUnit,
              category: r.category,
              units: {
                create: defaultUnits.map((u) => ({
                  name: u.name,
                  factor: u.factor,
                })),
              },
            },
          });
          ingredientId = created.id;
          createdCount += 1;
        } else {
          await tx.ingredient.update({
            where: { id: existing.id },
            data: { sku: r.sku, category: r.category, archivedAt: null, isActive: true },
          });
          ingredientId = existing.id;
          updatedCount += 1;
        }

        if (r.extraUnitName && r.extraUnitFactor) {
          await tx.ingredientUnit.upsert({
            where: {
              tenantId_ingredientId_name: {
                tenantId: user.tenantId,
                ingredientId,
                name: r.extraUnitName,
              },
            },
            update: { factor: r.extraUnitFactor },
            create: {
              tenantId: user.tenantId,
              ingredientId,
              name: r.extraUnitName,
              factor: r.extraUnitFactor,
            },
          });
        }
      }

      const finalSummary = { createdCount, updatedCount, totalProcessed: stored.rows.length };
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
        action: 'INGREDIENTS_IMPORTED',
        entityType: 'import_job',
        entityId: job.id,
        metadata: finalSummary,
        ip,
        tx,
      });

      return { jobId: job.id, status: ImportJobStatus.CONFIRMED, summary: finalSummary };
    });
  }

  async exportIngredients(
    user: AuthenticatedUser,
    format: 'xlsx' | 'csv' = 'xlsx',
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const items = await this.list(user, { includeArchived: false });
    const headers = ['Name', 'SKU', 'Base Unit', 'Category', 'Units'];
    const rows = items.map((ing) => [
      this.sanitizeCell(ing.name),
      this.sanitizeCell(ing.sku ?? ''),
      ing.baseUnit,
      this.sanitizeCell(ing.category),
      this.sanitizeCell(ing.units.map((u) => `${u.name}=${u.factor.toString()}`).join('; ')),
    ]);

    if (format === 'csv') {
      const csv = [headers, ...rows]
        .map((r) =>
          r
            .map((cell) =>
              /[",\n\r]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell,
            )
            .join(','),
        )
        .join('\r\n');
      return {
        buffer: Buffer.from(csv, 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        fileName: 'ingredients-export.csv',
      };
    }

    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Ingredients');
    sheet.addRow(headers);
    for (const r of rows) {
      sheet.addRow(r);
    }
    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'ingredients-export.xlsx',
    };
  }

  private sanitizeCell(value: string): string {
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  }

  private async parseSpreadsheet(file: UploadedIngredientFile): Promise<string[][]> {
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
