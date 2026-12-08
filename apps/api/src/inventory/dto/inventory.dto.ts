import { IngredientBaseUnit, PurchaseStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ListIngredientsQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @IsString()
  search?: string;
}

export class CreateIngredientDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  sku?: string;

  @IsEnum(IngredientBaseUnit)
  baseUnit: IngredientBaseUnit;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  category: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateIngredientDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  sku?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateIngredientUnitDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name: string;

  @IsNumberString()
  factor: string;
}

export class UpsertIngredientOutletDto {
  @IsNumberString()
  reorderLevel: string;

  @IsOptional()
  @IsNumberString()
  parLevel?: string | null;

  @IsOptional()
  @IsBoolean()
  isTracked?: boolean;
}

export class ExportIngredientsQueryDto {
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}

export class CreateSupplierDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  gstin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;
}

export class UpdateSupplierDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  gstin?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;
}

export class PurchaseLineInputDto {
  @IsUUID()
  ingredientId: string;

  @IsUUID()
  unitId: string;

  @IsNumberString()
  qty: string;

  @IsInt()
  @Min(0)
  unitPricePaise: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  taxRateBp?: number;
}

export class CreatePurchaseDto {
  @IsUUID()
  outletId: string;

  @IsUUID()
  supplierId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  invoiceNo: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'invoiceDate must be YYYY-MM-DD' })
  invoiceDate: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  otherChargesPaise?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineInputDto)
  lines: PurchaseLineInputDto[];
}

export class UpdatePurchaseDto {
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  invoiceNo?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'invoiceDate must be YYYY-MM-DD' })
  invoiceDate?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  otherChargesPaise?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineInputDto)
  lines?: PurchaseLineInputDto[];
}

export class ListPurchasesQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsEnum(PurchaseStatus)
  status?: PurchaseStatus;
}

export class OpeningStockLineDto {
  @IsUUID()
  ingredientId: string;

  @IsUUID()
  unitId: string;

  @IsNumberString()
  qty: string;

  @IsInt()
  @Min(0)
  unitCostPaise: number;
}

export class CreateOpeningStockDto {
  @IsUUID()
  outletId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OpeningStockLineDto)
  lines: OpeningStockLineDto[];
}

export class StockQueryDto {
  @IsUUID()
  outletId: string;
}

export const WASTAGE_REASONS = [
  'SPOILED',
  'EXPIRED',
  'SPILLED',
  'STAFF_MEAL',
  'OTHER',
] as const;
export type WastageReason = (typeof WASTAGE_REASONS)[number];

export class WastageLineDto {
  @IsUUID()
  ingredientId: string;

  @IsUUID()
  unitId: string;

  @IsNumberString()
  qty: string;

  @IsIn(WASTAGE_REASONS)
  reason: WastageReason;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class CreateWastageDto {
  @IsUUID()
  outletId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => WastageLineDto)
  lines: WastageLineDto[];
}

export class AdjustmentLineDto {
  @IsUUID()
  ingredientId: string;

  @IsUUID()
  unitId: string;

  @IsNumberString()
  qtyDelta: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class CreateAdjustmentDto {
  @IsUUID()
  outletId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AdjustmentLineDto)
  lines: AdjustmentLineDto[];
}

export class CreateStockCountDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateStockCountLineDto {
  @IsUUID()
  ingredientId: string;

  @IsNumberString()
  countedQty: string;

  @IsOptional()
  @IsUUID()
  unitId?: string;
}

export class UpdateStockCountDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpdateStockCountLineDto)
  lines?: UpdateStockCountLineDto[];
}

export class ListStockMovementsQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsUUID()
  ingredientId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}
