import { PrinterConnection, PrinterRole } from '@prisma/client';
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
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PrinterSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(20)
  @Max(64)
  charsPerLine?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(255)
  codePage?: number;

  @IsOptional()
  @IsBoolean()
  useRsInsteadOfRupee?: boolean;

  @IsOptional()
  @IsIn(['PARTIAL', 'FULL', 'NONE'])
  cutType?: 'PARTIAL' | 'FULL' | 'NONE';

  @IsOptional()
  @IsIn([0, 1, 'NONE'])
  drawerPin?: 0 | 1 | 'NONE';

  @IsOptional()
  @IsIn(['IMAGE', 'SKIP', 'ASCII_FALLBACK'])
  nonLatinMode?: 'IMAGE' | 'SKIP' | 'ASCII_FALLBACK';
}

export class PrinterDiagnosticChecksDto {
  @IsBoolean()
  ruler!: boolean;

  @IsBoolean()
  boldAndLarge!: boolean;

  @IsBoolean()
  rupeeSign!: boolean;

  @IsBoolean()
  hindiLine!: boolean;

  @IsBoolean()
  qrCode!: boolean;

  @IsBoolean()
  paperCut!: boolean;

  @IsBoolean()
  cashDrawer!: boolean;
}

export class SavePrinterDiagnosticsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  model!: string;

  @ValidateNested()
  @Type(() => PrinterDiagnosticChecksDto)
  checks!: PrinterDiagnosticChecksDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => PrinterSettingsDto)
  recommendedSettings?: PrinterSettingsDto;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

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

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PrinterSettingsDto)
  settings?: PrinterSettingsDto;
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

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PrinterSettingsDto)
  settings?: PrinterSettingsDto;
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
