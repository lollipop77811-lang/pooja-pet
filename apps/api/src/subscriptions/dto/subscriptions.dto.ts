import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';

export class CheckoutSubscriptionDto {
  @IsUUID()
  planId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  outlets: number;
}

export class ChangeSubscriptionDto {
  @IsOptional()
  @IsUUID()
  planId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outlets?: number;
}

export class UpdateBillingDetailsDto {
  @IsOptional()
  @IsString()
  billingLegalName?: string | null;

  @IsOptional()
  @IsString()
  billingGstin?: string | null;

  @IsOptional()
  @IsString()
  billingState?: string | null;
}
