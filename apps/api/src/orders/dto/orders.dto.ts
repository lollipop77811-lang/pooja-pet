import { AggregatorType, OrderStatus, OrderType, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class OrderItemInputDto {
  @IsUUID()
  clientId: string;

  @IsUUID()
  variantId: string;

  @IsInt()
  @Min(1)
  qty: number;

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  addonIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateOrderDto {
  @IsUUID()
  clientId: string;

  @IsUUID()
  outletId: string;

  @IsEnum(OrderType)
  orderType: OrderType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  channelCode: string;

  @IsOptional()
  @IsUUID()
  tableId?: string;

  @IsOptional()
  @IsEnum(AggregatorType)
  aggregator?: AggregatorType;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  aggregatorOrderRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  customerPhone?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  guests?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];
}

export class AddOrderItemsDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];
}

export class UpdateOrderItemDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  qty?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @IsOptional()
  @IsUUID()
  approvalId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class OrderVersionDto {
  @IsInt()
  @Min(1)
  version: number;
}

export class UpdateOrderDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  tableId?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  customerName?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20)
  customerPhone?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(200)
  guests?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @IsOptional()
  @IsUUID()
  approvalId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class CancelOrderDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class ListOrdersQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
}

export class BillDiscountDto {
  @IsIn(['PERCENT', 'AMOUNT'])
  type: 'PERCENT' | 'AMOUNT';

  @IsInt()
  @Min(0)
  value: number;
}

export class LineDiscountInputDto {
  @IsUUID()
  itemId: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => BillDiscountDto)
  discount?: BillDiscountDto | null;
}

export class ApplyDiscountDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => BillDiscountDto)
  orderDiscount?: BillDiscountDto | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineDiscountInputDto)
  lineDiscounts?: LineDiscountInputDto[];

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;

  @IsOptional()
  @IsUUID()
  approvalId?: string;
}

export class VoidOrderItemDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;

  @IsOptional()
  @IsUUID()
  approvalId?: string;
}

export class UpdateServiceChargeDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsBoolean()
  enabled: boolean;
}

export class CreatePaymentDto {
  @IsUUID()
  clientId: string;

  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @IsInt()
  @Min(1)
  amountPaise: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  tenderedPaise?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
}

export class SettleOrderDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePaymentDto)
  payments: CreatePaymentDto[];
}
