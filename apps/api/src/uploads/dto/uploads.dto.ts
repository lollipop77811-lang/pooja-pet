import { IsIn, IsInt, Max, Min } from 'class-validator';

export const ALLOWED_MENU_IMAGE_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedMenuImageContentType = (typeof ALLOWED_MENU_IMAGE_CONTENT_TYPES)[number];

export const MAX_MENU_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

export class SignMenuImageDto {
  @IsIn(ALLOWED_MENU_IMAGE_CONTENT_TYPES)
  contentType: AllowedMenuImageContentType;

  @IsInt()
  @Min(1)
  @Max(MAX_MENU_IMAGE_BYTES)
  sizeBytes: number;
}
