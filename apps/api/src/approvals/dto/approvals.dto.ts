import { ApprovalAction } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateApprovalDto {
  @IsUUID()
  outletId: string;

  @IsEnum(ApprovalAction)
  action: ApprovalAction;

  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  pin: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
