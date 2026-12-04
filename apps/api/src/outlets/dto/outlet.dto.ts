import { BusinessType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const OUTLET_GST_SCHEMES = ['REGULAR', 'COMPOSITION', 'UNREGISTERED'] as const;
export type OutletGstScheme = (typeof OUTLET_GST_SCHEMES)[number];

export class OutletServiceChargeSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(4000)
  rateBp?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(4000)
  taxRateBp?: number;
}

export class OutletSettingsDto {
  @IsOptional()
  @IsBoolean()
  pricesIncludeGst?: boolean;

  @IsOptional()
  @IsIn(OUTLET_GST_SCHEMES)
  gstScheme?: OutletGstScheme;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  legalName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  fssaiNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  invoicePrefix?: string;

  @IsOptional()
  @IsBoolean()
  roundOff?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => OutletServiceChargeSettingsDto)
  serviceCharge?: OutletServiceChargeSettingsDto;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  maxDiscountBpWithoutApproval?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  businessDayStartHour?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  receiptFooter?: string;
}

export const DEFAULT_OUTLET_SETTINGS: Required<
  Pick<
    OutletSettingsDto,
    | 'gstScheme'
    | 'roundOff'
    | 'maxDiscountBpWithoutApproval'
    | 'businessDayStartHour'
    | 'pricesIncludeGst'
  >
> & {
  serviceCharge: { enabled: boolean; rateBp: number; taxRateBp: number };
} = {
  pricesIncludeGst: false,
  gstScheme: 'REGULAR',
  roundOff: true,
  serviceCharge: { enabled: false, rateBp: 0, taxRateBp: 0 },
  maxDiscountBpWithoutApproval: 1000,
  businessDayStartHour: 4,
};

export class CreateOutletDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsEnum(BusinessType)
  businessType: BusinessType;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  gstin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;
}

export class UpdateOutletDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsEnum(BusinessType)
  businessType?: BusinessType;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  gstin?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @IsOptional()
  @IsObject()
  modules?: Record<string, boolean>;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OutletSettingsDto)
  settings?: OutletSettingsDto;
}
