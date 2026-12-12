import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class SubmitPilotFeedbackDto {
  @IsIn(['DASHBOARD', 'POS'])
  app!: 'DASHBOARD' | 'POS';

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  page!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  comment!: string;

  @IsOptional()
  @IsUUID()
  outletId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  screenshot?: string;
}

export class SetPilotCohortDto {
  @IsBoolean()
  isPilot!: boolean;
}
