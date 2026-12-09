import { SalaryDayDivisor, SalaryPayType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
} from 'class-validator';

export class ListSalaryStructuresQueryDto {
  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class CreateSalaryStructureDto {
  @IsUUID()
  userId: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'effectiveFrom must be YYYY-MM-DD',
  })
  effectiveFrom: string;

  @IsEnum(SalaryPayType)
  payType: SalaryPayType;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  amountPaise: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  overtimeRatePaisePerHour?: number | null;

  @IsOptional()
  @IsEnum(SalaryDayDivisor)
  dayDivisor?: SalaryDayDivisor;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateSalaryStructureDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'effectiveFrom must be YYYY-MM-DD',
  })
  effectiveFrom?: string;

  @IsOptional()
  @IsEnum(SalaryPayType)
  payType?: SalaryPayType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  amountPaise?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  overtimeRatePaisePerHour?: number | null;

  @IsOptional()
  @IsEnum(SalaryDayDivisor)
  dayDivisor?: SalaryDayDivisor;

  @IsOptional()
  @IsString()
  notes?: string | null;
}

export class ListSalaryAdvancesQueryDto {
  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class CreateSalaryAdvanceDto {
  @IsUUID()
  userId: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'date must be YYYY-MM-DD',
  })
  date: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountPaise: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  recoverPerMonthPaise: number;

  @IsOptional()
  @IsString()
  note?: string;
}

export class UpdateSalaryAdvanceDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'date must be YYYY-MM-DD',
  })
  date?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountPaise?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  recoverPerMonthPaise?: number;

  @IsOptional()
  @IsString()
  note?: string | null;
}

export class CreateSalarySheetDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}$/, {
    message: 'month must be YYYY-MM',
  })
  month: string;

  @IsOptional()
  @IsUUID()
  outletId?: string | null;
}

export class ListSalarySheetsQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}$/, {
    message: 'month must be YYYY-MM',
  })
  month?: string;

  @IsOptional()
  @IsUUID()
  outletId?: string;
}

export class UpdateSalaryLineDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  bonusPaise?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  otherDeductionPaise?: number;

  @IsOptional()
  @IsString()
  deductionNote?: string | null;
}

export class ReopenSalarySheetDto {
  @IsString()
  @IsNotEmpty()
  reason: string;
}

export class MarkSalaryLinePaidDto {
  @IsString()
  @IsNotEmpty()
  mode: string;

  @IsOptional()
  @IsString()
  ref?: string;

  @IsOptional()
  @IsString()
  date?: string;
}

export class ExportSalarySheetQueryDto {
  @IsIn(['xlsx', 'pdf'])
  format: 'xlsx' | 'pdf';
}
