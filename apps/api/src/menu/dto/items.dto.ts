import { FoodType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ChannelPriceInputDto {
  @IsUUID()
  channelId: string;

  @IsInt()
  @Min(0)
  pricePaise: number;
}

export class VariantInputDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsInt()
  @Min(0)
  pricePaise: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChannelPriceInputDto)
  channelPrices?: ChannelPriceInputDto[];
}

export class CreateItemDto {
  @IsUUID()
  categoryId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsEnum(FoodType)
  foodType: FoodType;

  @IsUUID()
  taxRuleId: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  imageKey?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => VariantInputDto)
  variants: VariantInputDto[];

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  addonGroupIds?: string[];
}

export class UpdateItemDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsEnum(FoodType)
  foodType?: FoodType;

  @IsOptional()
  @IsUUID()
  taxRuleId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  imageKey?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => VariantInputDto)
  variants?: VariantInputDto[];

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  addonGroupIds?: string[];
}

export class ReorderItemsDto {
  @IsUUID()
  categoryId: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsUUID(undefined, { each: true })
  orderedIds: string[];
}

function parseOptionalBoolean({ value }: { value: unknown }): boolean | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return value as boolean;
}

export class ListItemsQueryDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  search?: string;

  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  inclusive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ItemPricingQueryDto {
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  inclusive?: boolean;
}

export class SetItemAddonGroupsDto {
  @IsArray()
  @IsUUID(undefined, { each: true })
  groupIds: string[];
}

export class SetItemAvailabilityDto {
  @IsUUID()
  outletId: string;

  @IsBoolean()
  isAvailable: boolean;
}
