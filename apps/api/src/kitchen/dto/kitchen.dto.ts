import { KotStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateKitchenStationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  printerIds?: string[];
}

export class UpdateKitchenStationDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  printerIds?: string[];
}

export class StationRouteInputDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  itemId?: string;

  @IsUUID()
  stationId: string;
}

export class PutStationRoutesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StationRouteInputDto)
  routes: StationRouteInputDto[];
}

export class SendKotDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsUUID()
  clientId: string;
}

export class ListKotsQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsUUID()
  stationId?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsDateString()
  since?: string;
}

export class UpdateKotStatusDto {
  @IsEnum(KotStatus)
  status: KotStatus;

  @IsInt()
  @Min(1)
  version: number;
}

export class KotVersionDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
