import { InvoiceDocumentType, InvoiceStatus, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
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

export class CancelInvoiceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;

  @IsUUID()
  approvalId: string;

  @IsOptional()
  @IsEnum(PaymentMethod)
  refundMethod?: PaymentMethod;
}

export class CreditNoteLineInputDto {
  @IsUUID()
  orderItemId: string;

  @IsInt()
  @Min(1)
  qty: number;
}

export class CreateCreditNoteDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreditNoteLineInputDto)
  lines: CreditNoteLineInputDto[];

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;

  @IsEnum(PaymentMethod)
  refundMethod: PaymentMethod;

  @IsUUID()
  approvalId: string;
}

export class ListInvoicesQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  number?: string;

  @IsOptional()
  @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @IsOptional()
  @IsEnum(InvoiceDocumentType)
  documentType?: InvoiceDocumentType;

  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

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

export class InvoicesSummaryQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
