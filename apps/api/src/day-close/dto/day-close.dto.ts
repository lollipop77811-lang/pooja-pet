import { CashMovementType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class OpenDaySessionDto {
  @IsUUID()
  outletId: string;

  @IsInt()
  @Min(0)
  openingCashPaise: number;
}

export class CurrentDaySessionQueryDto {
  @IsUUID()
  outletId: string;
}

export class CreateCashMovementDto {
  @IsUUID()
  clientId: string;

  @IsEnum(CashMovementType)
  type: CashMovementType;

  @IsInt()
  @Min(1)
  amountPaise: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;

  @IsOptional()
  @IsUUID()
  approvalId?: string;
}

export class CloseDaySessionDto {
  @IsInt()
  @Min(0)
  countedCashPaise: number;

  @IsOptional()
  @IsObject()
  denominations?: Record<string, number>;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  differenceReason?: string;

  @IsOptional()
  @IsBoolean()
  carryForward?: boolean;
}

export class ReopenDaySessionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class ListDaySessionsQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}
