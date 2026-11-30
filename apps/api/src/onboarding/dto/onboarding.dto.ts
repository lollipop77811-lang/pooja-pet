import {
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class UpdateOnboardingDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  currentStep?: number;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(4, { each: true })
  completedSteps?: number[];

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(4, { each: true })
  skippedSteps?: number[];

  @IsOptional()
  @IsUUID()
  outletId?: string | null;
}
