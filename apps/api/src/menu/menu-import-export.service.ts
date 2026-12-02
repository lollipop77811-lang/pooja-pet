import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FoodType, ImportJobStatus, type Prisma } from '@prisma/client';
import { assertPaise, rupeesToPaise } from '@restaurant-saas/pricing';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';

const MAX_IMPORT_ROWS = 2000;
const VALID_FOOD_TYPES = new Set<string>(['VEG', 'NON_VEG', 'EGG', 'NONE']);

export type ImportRowStatus = 'OK' | 'WARNING' | 'ERROR';

export interface ImportRowValidation {
  rowNumber: number;
  status: ImportRowStatus;
  messages: string[];
}

export interface ImportSummary {
  categoriesToCreate: number;
  itemsToCreate: number;
  itemsToUpdate: number;
  variantsToCreate: number;
  errors: number;
  warnings: number;
}

interface ParsedImportRow {
  rowNumber: number;
  status: ImportRowStatus;
  messages: string[];
  categoryName: string;
  itemName: string;
  description: string | null;
  foodType: FoodType;
  taxRuleId: string;
  variantName: string;
  pricePaise: number;
  channelPrices: Array<{ channelId: string; pricePaise: number }>;
  hasAddonGroupsColumn: boolean;
  addonGroupIds: string[];
}

interface StoredImportResult {
  summary: ImportSummary;
  rows: ImportRowValidation[];
  parsedRows: ParsedImportRow[];
}

export interface PreviewImportResponse {
  jobId: string;
  summary: ImportSummary;
  rows: ImportRowValidation[];
}

export interface UploadedImportFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

export interface ConfirmImportResponse {
  jobId: string;
  status: ImportJobStatus;
  summary: ImportSummary;
  skippedErrorRows: ImportRowValidation[];
}

@Injectable()
export class MenuImportExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async generateTemplate(
    user: AuthenticatedUser,
    format: 'xlsx' | 'csv',
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const channels = await this.prisma.withTenant(user.tenantId, (tx) =>
      tx.salesChannel.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    );

    const headers = [
      'Category',
      'Item Name',
      'Description',
      'Food Type',
      'GST %',
      'Variant Name',
      'Price (Rs)',
      ...channels.map((ch) => `Price - ${ch.name}`),
      'Add-on Groups',
    ];

    const exampleRows: string[][] = [
      [
        'Starters',
        'Paneer Tikka',
        'Chargrilled cottage cheese',
        'VEG',
        '5',
        'Half',
        '220.00',
        ...channels.map((_, idx) => (idx === 0 ? '220.00' : '')),
        '',
      ],
      [
        'Starters',
        'Paneer Tikka',
        'Chargrilled cottage cheese',
        'VEG',
        '5',
        'Full',
        '380.00',
        ...channels.map(() => ''),
        '',
      ],
      [
        'Beverages',
        'Masala Chai',
        'Spiced Indian tea',
        'VEG',
        '5',
        '',
        '40.00',
        ...channels.map(() => ''),
        '',
      ],
    ];

    if (format === 'csv') {
      const csv = this.buildCsv([headers, ...exampleRows]);
      return {
        buffer: Buffer.from(csv, 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        fileName: 'menu-import-template.csv',
      };
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Menu Template');
    sheet.addRow(headers);
    for (const row of exampleRows) {
      sheet.addRow(row);
    }

    const instructions = workbook.addWorksheet('Instructions');
    instructions.addRow(['Column', 'Required', 'Description']);
    instructions.addRow(['Category', 'Yes', 'Menu category name (created automatically if new)']);
    instructions.addRow(['Item Name', 'Yes', 'Item name (matched case-insensitively with Category)']);
    instructions.addRow(['Description', 'No', 'Optional item description']);
    instructions.addRow(['Food Type', 'Yes', 'VEG, NON_VEG, EGG, or NONE']);
    instructions.addRow(['GST %', 'Yes', 'Must match an existing tax rule (e.g. 0, 5, 12, 18)']);
    instructions.addRow(['Variant Name', 'No', 'Blank defaults to "Regular"']);
    instructions.addRow(['Price (Rs)', 'Yes', 'Default price in rupees (up to 2 decimals, e.g. 199.50)']);
    instructions.addRow([
      'Price - <Channel Name>',
      'No',
      'Optional override price for that sales channel',
    ]);
    instructions.addRow([
      'Add-on Groups',
      'No',
      'Comma-separated add-on group names (unknown names produce warnings)',
    ]);
    instructions.addRow(['Limits', '', 'Max 5 MB file size, max 2000 rows per import']);

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'menu-import-template.xlsx',
    };
  }

  async previewImport(
    user: AuthenticatedUser,
    file: UploadedImportFile,
  ): Promise<PreviewImportResponse> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Import file is required');
    }

    const rawMatrix = await this.parseSpreadsheet(file);
    if (rawMatrix.length < 2) {
      throw new BadRequestException('Import file must contain a header row and at least one data row');
    }

    const headerRow = rawMatrix[0].map((h) => h.trim());
    const dataRows = rawMatrix.slice(1).filter((r) => r.some((cell) => cell.trim() !== ''));

    if (dataRows.length === 0) {
      throw new BadRequestException('Import file contains no data rows');
    }
    if (dataRows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `Import file has ${dataRows.length} rows, exceeding the maximum of ${MAX_IMPORT_ROWS} rows`,
      );
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [channels, taxRules, categories, items, addonGroups] = await Promise.all([
        tx.salesChannel.findMany({ where: { tenantId: user.tenantId, archivedAt: null } }),
        tx.taxRule.findMany({ where: { tenantId: user.tenantId, archivedAt: null } }),
        tx.menuCategory.findMany({ where: { tenantId: user.tenantId, archivedAt: null } }),
        tx.menuItem.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          include: {
            category: true,
            variants: { where: { archivedAt: null } },
          },
        }),
        tx.addonGroup.findMany({ where: { tenantId: user.tenantId, archivedAt: null } }),
      ]);

      const channelByNameLower = new Map(channels.map((c) => [c.name.trim().toLowerCase(), c]));
      const taxRuleByRateBp = new Map(taxRules.map((t) => [t.rateBp, t]));
      const categorySetLower = new Set(categories.map((c) => c.name.trim().toLowerCase()));
      const addonGroupByNameLower = new Map(
        addonGroups.map((g) => [g.name.trim().toLowerCase(), g]),
      );

      const existingItemByKey = new Map(
        items.map((item) => [
          `${item.category.name.trim().toLowerCase()}:::${item.name.trim().toLowerCase()}`,
          item,
        ]),
      );

      // Map header columns
      const headerIdx = new Map<string, number>();
      const channelColumns: Array<{ index: number; header: string; channelId?: string }> = [];
      const unknownChannelHeaders: string[] = [];

      headerRow.forEach((col, index) => {
        const lower = col.toLowerCase();
        headerIdx.set(lower, index);

        const pricePrefixMatch = /^price\s*-\s*(.+)$/i.exec(col);
        if (pricePrefixMatch) {
          const channelName = pricePrefixMatch[1].trim();
          const matchedChannel = channelByNameLower.get(channelName.toLowerCase());
          if (!matchedChannel) {
            unknownChannelHeaders.push(col);
            channelColumns.push({ index, header: col });
          } else {
            channelColumns.push({ index, header: col, channelId: matchedChannel.id });
          }
        }
      });

      const colIndex = {
        category: headerIdx.get('category') ?? -1,
        itemName: headerIdx.get('item name') ?? -1,
        description: headerIdx.get('description') ?? -1,
        foodType: headerIdx.get('food type') ?? -1,
        gst: headerIdx.get('gst %') ?? -1,
        variantName: headerIdx.get('variant name') ?? -1,
        price: headerIdx.get('price (rs)') ?? -1,
        addonGroups: headerIdx.get('add-on groups') ?? -1,
      };

      const seenRowKeys = new Set<string>();
      const newCategoriesSet = new Set<string>();
      const itemsToCreateSet = new Set<string>();
      const itemsToUpdateSet = new Set<string>();
      let variantsToCreate = 0;
      let errorCount = 0;
      let warningCount = 0;

      const parsedRows: ParsedImportRow[] = [];
      const rowValidations: ImportRowValidation[] = [];

      for (let i = 0; i < rawMatrix.length - 1; i++) {
        const raw = rawMatrix[i + 1];
        if (!raw.some((cell) => cell.trim() !== '')) {
          continue;
        }
        const rowNumber = i + 2;
        const errors: string[] = [];
        const warnings: string[] = [];

        if (unknownChannelHeaders.length > 0) {
          errors.push(`Unknown sales channel column(s): ${unknownChannelHeaders.join(', ')}`);
        }

        const getCell = (idx: number): string => (idx >= 0 ? (raw[idx] ?? '').trim() : '');

        const categoryName = getCell(colIndex.category);
        const itemName = getCell(colIndex.itemName);
        const description = getCell(colIndex.description) || null;
        const foodTypeRaw = getCell(colIndex.foodType).toUpperCase();
        const gstRaw = getCell(colIndex.gst);
        const variantName = getCell(colIndex.variantName) || 'Regular';
        const priceRaw = getCell(colIndex.price);
        const addonGroupsRaw = getCell(colIndex.addonGroups);

        if (!categoryName) errors.push('Category is required');
        if (!itemName) errors.push('Item Name is required');
        if (!foodTypeRaw) {
          errors.push('Food Type is required');
        } else if (!VALID_FOOD_TYPES.has(foodTypeRaw)) {
          errors.push(`Invalid Food Type "${foodTypeRaw}" (expected VEG, NON_VEG, EGG, or NONE)`);
        }

        let matchedTaxRuleId = '';
        if (!gstRaw) {
          errors.push('GST % is required');
        } else {
          const parsedBp = this.parseGstPercentToBp(gstRaw);
          if (parsedBp === null) {
            errors.push(`Invalid GST % "${gstRaw}"`);
          } else {
            const rule = taxRuleByRateBp.get(parsedBp);
            if (!rule) {
              errors.push(`No active tax rule matches GST ${gstRaw}`);
            } else {
              matchedTaxRuleId = rule.id;
            }
          }
        }

        let pricePaise = 0;
        if (!priceRaw) {
          errors.push('Price (Rs) is required');
        } else {
          try {
            pricePaise = rupeesToPaise(priceRaw);
          } catch {
            errors.push(`Invalid Price (Rs) "${priceRaw}"`);
          }
        }

        const channelPrices: Array<{ channelId: string; pricePaise: number }> = [];
        for (const chCol of channelColumns) {
          if (!chCol.channelId) continue;
          const val = getCell(chCol.index);
          if (!val) continue;
          try {
            channelPrices.push({
              channelId: chCol.channelId,
              pricePaise: rupeesToPaise(val),
            });
          } catch {
            errors.push(`Invalid price "${val}" in column "${chCol.header}"`);
          }
        }

        if (categoryName && itemName) {
          const dupKey = `${categoryName.toLowerCase()}:::${itemName.toLowerCase()}:::${variantName.toLowerCase()}`;
          if (seenRowKeys.has(dupKey)) {
            errors.push(
              `Duplicate row for (${categoryName}, ${itemName}, ${variantName})`,
            );
          } else {
            seenRowKeys.add(dupKey);
          }
        }

        const addonGroupIds: string[] = [];
        const hasAddonGroupsColumn = colIndex.addonGroups >= 0;
        if (hasAddonGroupsColumn && addonGroupsRaw) {
          const parts = addonGroupsRaw
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean);
          for (const gName of parts) {
            const matched = addonGroupByNameLower.get(gName.toLowerCase());
            if (!matched) {
              warnings.push(`Unknown add-on group "${gName}" will be skipped`);
            } else if (!addonGroupIds.includes(matched.id)) {
              addonGroupIds.push(matched.id);
            }
          }
        }

        const status: ImportRowStatus =
          errors.length > 0 ? 'ERROR' : warnings.length > 0 ? 'WARNING' : 'OK';
        const messages = [...errors, ...warnings];

        if (status === 'ERROR') {
          errorCount++;
        } else {
          if (status === 'WARNING') {
            warningCount++;
          }
          const catLower = categoryName.toLowerCase();
          if (!categorySetLower.has(catLower)) {
            newCategoriesSet.add(catLower);
          }
          const itemKey = `${catLower}:::${itemName.toLowerCase()}`;
          const existingItem = existingItemByKey.get(itemKey);
          if (!existingItem) {
            itemsToCreateSet.add(itemKey);
            variantsToCreate++;
          } else {
            itemsToUpdateSet.add(itemKey);
            const hasVariant = existingItem.variants.some(
              (v) => v.name.trim().toLowerCase() === variantName.toLowerCase(),
            );
            if (!hasVariant) {
              variantsToCreate++;
            }
          }
        }

        rowValidations.push({ rowNumber, status, messages });
        parsedRows.push({
          rowNumber,
          status,
          messages,
          categoryName,
          itemName,
          description,
          foodType: (VALID_FOOD_TYPES.has(foodTypeRaw) ? foodTypeRaw : 'NONE') as FoodType,
          taxRuleId: matchedTaxRuleId,
          variantName,
          pricePaise,
          channelPrices,
          hasAddonGroupsColumn,
          addonGroupIds,
        });
      }

      const summary: ImportSummary = {
        categoriesToCreate: newCategoriesSet.size,
        itemsToCreate: itemsToCreateSet.size,
        itemsToUpdate: itemsToUpdateSet.size,
        variantsToCreate,
        errors: errorCount,
        warnings: warningCount,
      };

      const storedResult: StoredImportResult = {
        summary,
        rows: rowValidations,
        parsedRows,
      };

      const job = await tx.importJob.create({
        data: {
          tenantId: user.tenantId,
          status: ImportJobStatus.PREVIEWED,
          fileName: file.originalname || 'import',
          summary: summary as unknown as Prisma.InputJsonValue,
          result: storedResult as unknown as Prisma.InputJsonValue,
          createdBy: user.userId,
        },
      });

      return {
        jobId: job.id,
        summary,
        rows: rowValidations,
      };
    });
  }

  async confirmImport(
    user: AuthenticatedUser,
    jobId: string,
    skipErrors: boolean,
    ip: string,
  ): Promise<ConfirmImportResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const job = await tx.importJob.findFirst({
        where: { id: jobId, tenantId: user.tenantId },
      });
      if (!job) {
        throw new NotFoundException('Import job not found');
      }
      if (job.status === ImportJobStatus.CONFIRMED) {
        throw new ConflictException('Import job has already been confirmed');
      }

      const stored = job.result as unknown as StoredImportResult;
      if (stored.summary.errors > 0 && !skipErrors) {
        throw new BadRequestException(
          `Import job has ${stored.summary.errors} error row(s). Fix errors or pass ?skipErrors=true.`,
        );
      }

      const skippedErrorRows = stored.rows.filter((r) => r.status === 'ERROR');
      const rowsToApply = stored.parsedRows.filter((r) => r.status !== 'ERROR');

      // Load current tenant categories and items
      const [existingCategories, existingItems] = await Promise.all([
        tx.menuCategory.findMany({ where: { tenantId: user.tenantId, archivedAt: null } }),
        tx.menuItem.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          include: {
            category: true,
            variants: { where: { archivedAt: null } },
          },
        }),
      ]);

      const categoryByNameLower = new Map(
        existingCategories.map((c) => [c.name.trim().toLowerCase(), c]),
      );
      let nextCatSortOrder =
        existingCategories.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1;

      const itemByKey = new Map(
        existingItems.map((item) => [
          `${item.category.name.trim().toLowerCase()}:::${item.name.trim().toLowerCase()}`,
          item,
        ]),
      );

      // Group rows by (categoryNameLower, itemNameLower)
      const groupedRows = new Map<string, ParsedImportRow[]>();
      for (const row of rowsToApply) {
        const key = `${row.categoryName.toLowerCase()}:::${row.itemName.toLowerCase()}`;
        const list = groupedRows.get(key) ?? [];
        list.push(row);
        groupedRows.set(key, list);
      }

      for (const [itemKey, itemRows] of groupedRows.entries()) {
        const primary = itemRows[0];
        const catLower = primary.categoryName.toLowerCase();

        let category = categoryByNameLower.get(catLower);
        if (!category) {
          category = await tx.menuCategory.create({
            data: {
              tenantId: user.tenantId,
              name: primary.categoryName,
              sortOrder: nextCatSortOrder++,
            },
          });
          categoryByNameLower.set(catLower, category);
        }

        const existingItem = itemByKey.get(itemKey);
        if (!existingItem) {
          const item = await tx.menuItem.create({
            data: {
              tenantId: user.tenantId,
              categoryId: category.id,
              name: primary.itemName,
              description: primary.description,
              foodType: primary.foodType,
              taxRuleId: primary.taxRuleId,
            },
          });

          for (let i = 0; i < itemRows.length; i++) {
            const r = itemRows[i];
            const variant = await tx.variant.create({
              data: {
                tenantId: user.tenantId,
                itemId: item.id,
                name: r.variantName,
                pricePaise: assertPaise(r.pricePaise),
                sortOrder: i,
              },
            });
            for (const cp of r.channelPrices) {
              await tx.channelPrice.create({
                data: {
                  tenantId: user.tenantId,
                  variantId: variant.id,
                  channelId: cp.channelId,
                  pricePaise: assertPaise(cp.pricePaise),
                },
              });
            }
          }

          if (primary.hasAddonGroupsColumn && primary.addonGroupIds.length > 0) {
            for (let i = 0; i < primary.addonGroupIds.length; i++) {
              await tx.itemAddonGroup.create({
                data: {
                  tenantId: user.tenantId,
                  itemId: item.id,
                  groupId: primary.addonGroupIds[i],
                  sortOrder: i,
                },
              });
            }
          }
        } else {
          await tx.menuItem.update({
            where: { id: existingItem.id },
            data: {
              description: primary.description,
              foodType: primary.foodType,
              taxRuleId: primary.taxRuleId,
            },
          });

          const existingVariantByNameLower = new Map(
            existingItem.variants.map((v) => [v.name.trim().toLowerCase(), v]),
          );
          let nextVariantSortOrder =
            existingItem.variants.reduce((max, v) => Math.max(max, v.sortOrder), -1) + 1;

          for (const r of itemRows) {
            const existingVariant = existingVariantByNameLower.get(r.variantName.toLowerCase());
            let variantId: string;
            if (existingVariant) {
              await tx.variant.update({
                where: { id: existingVariant.id },
                data: { pricePaise: assertPaise(r.pricePaise) },
              });
              variantId = existingVariant.id;
            } else {
              const createdVariant = await tx.variant.create({
                data: {
                  tenantId: user.tenantId,
                  itemId: existingItem.id,
                  name: r.variantName,
                  pricePaise: assertPaise(r.pricePaise),
                  sortOrder: nextVariantSortOrder++,
                },
              });
              variantId = createdVariant.id;
            }

            await tx.channelPrice.deleteMany({
              where: { tenantId: user.tenantId, variantId },
            });
            for (const cp of r.channelPrices) {
              await tx.channelPrice.create({
                data: {
                  tenantId: user.tenantId,
                  variantId,
                  channelId: cp.channelId,
                  pricePaise: assertPaise(cp.pricePaise),
                },
              });
            }
          }

          if (primary.hasAddonGroupsColumn) {
            await tx.itemAddonGroup.deleteMany({
              where: { tenantId: user.tenantId, itemId: existingItem.id },
            });
            for (let i = 0; i < primary.addonGroupIds.length; i++) {
              await tx.itemAddonGroup.create({
                data: {
                  tenantId: user.tenantId,
                  itemId: existingItem.id,
                  groupId: primary.addonGroupIds[i],
                  sortOrder: i,
                },
              });
            }
          }
        }
      }

      await tx.importJob.update({
        where: { id: jobId },
        data: {
          status: ImportJobStatus.CONFIRMED,
          confirmedAt: new Date(),
        },
      });

      await tx.tenant.update({
        where: { id: user.tenantId },
        data: { menuVersion: { increment: 1 } },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'MENU_IMPORT_CONFIRMED',
        entityType: 'import_job',
        entityId: jobId,
        metadata: {
          fileName: job.fileName,
          summary: stored.summary,
          skipErrors,
          skippedErrorCount: skippedErrorRows.length,
        },
        ip,
        tx,
      });

      return {
        jobId,
        status: ImportJobStatus.CONFIRMED,
        summary: stored.summary,
        skippedErrorRows,
      };
    });
  }

  async exportMenu(
    user: AuthenticatedUser,
    format: 'xlsx' | 'csv',
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const { channels, items } = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const [ch, it] = await Promise.all([
        tx.salesChannel.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.menuItem.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          include: {
            category: true,
            taxRule: true,
            variants: {
              where: { archivedAt: null },
              orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              include: { channelPrices: true },
            },
            itemAddonGroups: {
              orderBy: { sortOrder: 'asc' },
              include: { group: true },
            },
          },
          orderBy: [
            { category: { sortOrder: 'asc' } },
            { sortOrder: 'asc' },
            { createdAt: 'asc' },
          ],
        }),
      ]);
      return { channels: ch, items: it };
    });

    const headers = [
      'Category',
      'Item Name',
      'Description',
      'Food Type',
      'GST %',
      'Variant Name',
      'Price (Rs)',
      ...channels.map((ch) => `Price - ${ch.name}`),
      'Add-on Groups',
    ].map((h) => this.sanitizeSpreadsheetCell(h));

    const rows: string[][] = [];
    for (const item of items) {
      const addonNames = item.itemAddonGroups
        .filter((g) => g.group.archivedAt === null)
        .map((g) => g.group.name)
        .join(', ');
      const gstText = this.formatBpAsPercent(item.taxRule.rateBp);

      for (const variant of item.variants) {
        const cpMap = new Map(variant.channelPrices.map((cp) => [cp.channelId, cp.pricePaise]));
        const rawRow = [
          item.category.name,
          item.name,
          item.description ?? '',
          item.foodType,
          gstText,
          variant.name,
          this.formatPaiseAsRupeesDecimal(variant.pricePaise),
          ...channels.map((ch) => {
            const override = cpMap.get(ch.id);
            return override !== undefined ? this.formatPaiseAsRupeesDecimal(override) : '';
          }),
          addonNames,
        ];
        rows.push(rawRow.map((cell) => this.sanitizeSpreadsheetCell(cell)));
      }
    }

    if (format === 'csv') {
      const csv = this.buildCsv([headers, ...rows]);
      return {
        buffer: Buffer.from(csv, 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        fileName: 'menu-export.csv',
      };
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Menu Export');
    sheet.addRow(headers);
    for (const row of rows) {
      sheet.addRow(row);
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'menu-export.xlsx',
    };
  }

  // ==================== Helpers ====================

  private async parseSpreadsheet(file: UploadedImportFile): Promise<string[][]> {
    const isXlsx =
      file.originalname.toLowerCase().endsWith('.xlsx') ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      (file.buffer.length >= 2 && file.buffer[0] === 0x50 && file.buffer[1] === 0x4b);

    if (isXlsx) {
      const workbook = new ExcelJS.Workbook();
      const uint8 = new Uint8Array(file.buffer);
      await workbook.xlsx.load(uint8 as unknown as ExcelJS.Buffer);
      const worksheet =
        workbook.getWorksheet('Menu Template') ??
        workbook.getWorksheet('Menu Export') ??
        workbook.worksheets[0];
      if (!worksheet) {
        throw new BadRequestException('Workbook contains no worksheets');
      }

      const matrix: string[][] = [];
      worksheet.eachRow({ includeEmpty: false }, (row) => {
        const values = row.values as ExcelJS.CellValue[];
        // ExcelJS row.values is 1-indexed
        const rowCells = values.slice(1).map((cell) => this.extractCellText(cell));
        matrix.push(rowCells);
      });
      return matrix;
    }

    const text = file.buffer.toString('utf8');
    const records = parseCsv(text, {
      columns: false,
      skip_empty_lines: false,
      relax_column_count: true,
      bom: true,
    }) as string[][];
    return records;
  }

  private extractCellText(cell: ExcelJS.CellValue): string {
    if (cell === null || cell === undefined) {
      return '';
    }
    if (typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean') {
      return String(cell);
    }
    if (cell instanceof Date) {
      return cell.toISOString();
    }
    if (typeof cell === 'object') {
      if ('text' in cell && typeof cell.text === 'string') {
        return cell.text;
      }
      if ('result' in cell && cell.result !== undefined && cell.result !== null) {
        const res = cell.result;
        if (typeof res === 'string' || typeof res === 'number' || typeof res === 'boolean') {
          return String(res);
        }
        return JSON.stringify(res);
      }
      if ('richText' in cell && Array.isArray(cell.richText)) {
        return cell.richText.map((part) => part.text).join('');
      }
      return '';
    }
    return '';
  }

  private parseGstPercentToBp(text: string): number | null {
    const cleaned = text.trim().replace(/%$/, '').trim();
    if (!cleaned) {
      return null;
    }
    try {
      // Rupees-to-paise multiplies decimal string by 100 using BigInt (no floats),
      // which equals percentage -> basis points (5 -> 500, 12.5 -> 1250).
      return rupeesToPaise(cleaned);
    } catch {
      return null;
    }
  }

  private formatBpAsPercent(rateBp: number): string {
    const whole = BigInt(rateBp) / 100n;
    const frac = BigInt(rateBp) % 100n;
    if (frac === 0n) {
      return whole.toString();
    }
    const fracTrimmed = frac.toString().padStart(2, '0').replace(/0+$/, '');
    return `${whole.toString()}.${fracTrimmed}`;
  }

  private formatPaiseAsRupeesDecimal(paise: number): string {
    const safe = BigInt(assertPaise(paise));
    const whole = safe / 100n;
    const frac = safe % 100n;
    return `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
  }

  private sanitizeSpreadsheetCell(value: string): string {
    if (/^[=+\-@]/.test(value)) {
      return `'${value}`;
    }
    return value;
  }

  private buildCsv(rows: string[][]): string {
    return rows
      .map((row) =>
        row
          .map((cell) => {
            if (/[",\r\n]/.test(cell)) {
              return `"${cell.replace(/"/g, '""')}"`;
            }
            return cell;
          })
          .join(','),
      )
      .join('\n');
  }
}
