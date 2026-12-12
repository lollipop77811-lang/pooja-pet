import { SyncReviewStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class RegisterPosDeviceDto {
  @IsUUID()
  outletId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{2}$/, {
    message: 'deviceCode must be exactly 2 alphanumeric characters',
  })
  deviceCode?: string;
}

export class CreatePosPairCodeDto {
  @IsUUID()
  outletId: string;
}

export class PairPosDeviceDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Pairing code must be 6 digits' })
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{2}$/, {
    message: 'deviceCode must be exactly 2 alphanumeric characters',
  })
  deviceCode?: string;
}

export const SYNC_COMMAND_TYPES = [
  'CREATE_ORDER',
  'ADD_ITEMS',
  'UPDATE_ITEM',
  'VOID_UNSENT_ITEM',
  'SEND_KOT',
  'APPLY_DISCOUNT',
  'ISSUE_INVOICE',
  'ADD_PAYMENT',
  'CLOSE_ORDER',
] as const;

export type SyncCommandType = (typeof SYNC_COMMAND_TYPES)[number];

export class SyncCommandDto {
  @IsUUID()
  clientId: string;

  @IsIn(SYNC_COMMAND_TYPES)
  type: SyncCommandType;

  @IsISO8601()
  createdAt: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  menuVersion: number;

  @IsObject()
  payload: Record<string, unknown>;
}

export class SyncBatchDto {
  @IsUUID()
  deviceId: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncCommandDto)
  commands: SyncCommandDto[];
}

export class ListSyncReviewsQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsEnum(SyncReviewStatus)
  status?: SyncReviewStatus;
}

export class ResolveSyncReviewDto {
  @IsIn(['APPROVE', 'RESOLVE', 'DISMISS'])
  action: 'APPROVE' | 'RESOLVE' | 'DISMISS';

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note: string;
}
