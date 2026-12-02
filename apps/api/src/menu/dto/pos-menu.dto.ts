import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

export class PosMenuQueryDto {
  @IsUUID()
  outletId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  channel: string;
}

export class MenuVersionQueryDto {
  @IsUUID()
  outletId: string;
}
