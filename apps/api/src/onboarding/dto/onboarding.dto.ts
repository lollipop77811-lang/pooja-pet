import { BusinessType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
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

export class UpdateOnboardingDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  currentStep?: number;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(6, { each: true })
  completedSteps?: number[];

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(6, { each: true })
  skippedSteps?: number[];

  @IsOptional()
  @IsUUID()
  outletId?: string | null;
}

export class SampleMenuItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  category: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(10_000_000)
  pricePaise: number;
}

export class ApplySampleMenuDto {
  @IsOptional()
  @IsEnum(BusinessType)
  businessType?: BusinessType;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SampleMenuItemDto)
  items?: SampleMenuItemDto[];
}
