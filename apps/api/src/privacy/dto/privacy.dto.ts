import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class RequestClosureDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UpdateRetentionSettingsDto {
  @IsInt()
  @Min(1)
  @Max(15)
  taxRetentionYears!: number;
}

export class AnonymiseDinerDto {
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsUUID()
  orderId?: string;
}
