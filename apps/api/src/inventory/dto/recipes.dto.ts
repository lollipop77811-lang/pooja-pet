import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class RecipeLineInputDto {
  @IsUUID()
  ingredientId: string;

  @IsUUID()
  unitId: string;

  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @IsNumberString()
  qty: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50_000)
  wastageBp?: number;
}

export class UpsertRecipeDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecipeLineInputDto)
  lines: RecipeLineInputDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CopyRecipeDto {
  @IsUUID()
  fromVariantId: string;

  @IsUUID()
  toVariantId: string;

  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @IsNumberString()
  multiplier: string;
}

export class ListRecipesQueryDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' || value === true ? true : value === 'false' || value === false ? false : undefined,
  )
  @IsBoolean()
  missing?: boolean;

  @IsOptional()
  @IsUUID()
  outletId?: string;
}

export class RecipeOutletQueryDto {
  @IsOptional()
  @IsUUID()
  outletId?: string;
}

export class RecipeImportFormatQueryDto {
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}

export class ConfirmRecipeImportQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  skipErrors?: boolean;
}
