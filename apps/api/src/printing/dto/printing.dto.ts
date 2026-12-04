import { PrinterConnection, PrinterRole } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePrinterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsEnum(PrinterRole)
  role?: PrinterRole;

  @IsOptional()
  @IsEnum(PrinterConnection)
  connection?: PrinterConnection;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  host?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsOptional()
  @IsInt()
  @IsIn([58, 80])
  paperWidth?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdatePrinterDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsEnum(PrinterRole)
  role?: PrinterRole;

  @IsOptional()
  @IsEnum(PrinterConnection)
  connection?: PrinterConnection;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  host?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsOptional()
  @IsInt()
  @IsIn([58, 80])
  paperWidth?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class CreatePairCodeDto {
  @IsUUID()
  outletId: string;
}

export class PairDeviceDto {
  @IsString()
  @Length(6, 6)
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;
}

export class PrintInvoiceDto {
  @IsOptional()
  @IsUUID()
  printerId?: string;

  @IsOptional()
  @IsBoolean()
  reprint?: boolean;
}
