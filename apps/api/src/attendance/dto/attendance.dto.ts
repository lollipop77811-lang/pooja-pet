import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const YM_REGEX = /^\d{4}-\d{2}$/;

export class OutletQueryDto {
  @IsUUID()
  outletId: string;
}

export class CreateShiftDto {
  @IsUUID()
  outletId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @Matches(HHMM_REGEX, { message: 'startTime must be HH:MM (24h)' })
  startTime: string;

  @Matches(HHMM_REGEX, { message: 'endTime must be HH:MM (24h)' })
  endTime: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  breakMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  graceMinutes?: number;
}

export class UpdateShiftDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @Matches(HHMM_REGEX, { message: 'startTime must be HH:MM (24h)' })
  startTime?: string;

  @IsOptional()
  @Matches(HHMM_REGEX, { message: 'endTime must be HH:MM (24h)' })
  endTime?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  breakMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  graceMinutes?: number;
}

export class GetRosterQueryDto {
  @IsUUID()
  outletId: string;

  @Matches(YMD_REGEX, { message: 'week must be YYYY-MM-DD' })
  week: string;
}

export class UpsertRosterDto {
  @IsUUID()
  outletId: string;

  @IsUUID()
  userId: string;

  @IsOptional()
  @IsUUID()
  shiftId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  weekday?: number;

  @IsOptional()
  @Matches(YMD_REGEX, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @IsBoolean()
  isWeekOff?: boolean;
}

export class ClockInDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsUUID()
  outletId?: string;

  @IsOptional()
  @IsDateString()
  at?: string;
}

export class ClockOutDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsDateString()
  at?: string;
}

export class CreateManualAttendanceDto {
  @IsUUID()
  outletId: string;

  @IsUUID()
  userId: string;

  @IsOptional()
  @Matches(YMD_REGEX, { message: 'businessDate must be YYYY-MM-DD' })
  businessDate?: string;

  @IsDateString()
  clockInAt: string;

  @IsOptional()
  @IsDateString()
  clockOutAt?: string;

  @IsOptional()
  @IsBoolean()
  isLate?: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class CorrectAttendanceDto {
  @IsOptional()
  @Matches(YMD_REGEX, { message: 'businessDate must be YYYY-MM-DD' })
  businessDate?: string;

  @IsOptional()
  @IsDateString()
  clockInAt?: string;

  @IsOptional()
  @IsDateString()
  clockOutAt?: string | null;

  @IsOptional()
  @IsBoolean()
  isLate?: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class ListAttendanceQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @Matches(YMD_REGEX, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

export class AttendanceSummaryQueryDto {
  @IsUUID()
  outletId: string;

  @Matches(YM_REGEX, { message: 'month must be YYYY-MM' })
  month: string;
}

export class UpdateAttendanceSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  presentPercent?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  halfDayPercent?: number;
}

export class CreateLeaveTypeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name: string;

  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isPaid: boolean;
}

export class UpdateLeaveTypeDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;
}

export class CreateLeaveRecordDto {
  @IsUUID()
  outletId: string;

  @IsUUID()
  userId: string;

  @Matches(YMD_REGEX, { message: 'date must be YYYY-MM-DD' })
  date: string;

  @IsUUID()
  leaveTypeId: string;

  @IsOptional()
  @IsBoolean()
  halfDay?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ListLeavesQueryDto {
  @IsUUID()
  outletId: string;

  @IsOptional()
  @Matches(YMD_REGEX)
  from?: string;

  @IsOptional()
  @Matches(YMD_REGEX)
  to?: string;
}

export class CreateHolidayDto {
  @IsOptional()
  @IsUUID()
  outletId?: string;

  @Matches(YMD_REGEX, { message: 'date must be YYYY-MM-DD' })
  date: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;
}

export class UpdateHolidayDto {
  @IsOptional()
  @Matches(YMD_REGEX, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;
}

export class ListHolidaysQueryDto {
  @IsOptional()
  @IsUUID()
  outletId?: string;

  @IsOptional()
  @Matches(YM_REGEX, { message: 'month must be YYYY-MM' })
  month?: string;
}
