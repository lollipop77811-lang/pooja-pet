import { OrderType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';

export class ReportQueryDto {
  @IsOptional()
  @Transform(({ value }) => {
    if (Array.isArray(value)) return value as string[];
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v.length > 0);
    }
    return undefined;
  })
  @IsArray()
  @IsUUID('4', { each: true })
  outletIds?: string[];

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'fromDate must be YYYY-MM-DD' })
  fromDate: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'toDate must be YYYY-MM-DD' })
  toDate: string;

  @IsOptional()
  @IsIn(['day', 'outlet', 'orderType'])
  groupBy?: 'day' | 'outlet' | 'orderType';

  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @IsOptional()
  @IsEnum(OrderType)
  orderType?: OrderType;
}

export class ExportReportQueryDto extends ReportQueryDto {
  @IsIn(['xlsx', 'pdf', 'csv'])
  format: 'xlsx' | 'pdf' | 'csv';
}
