import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import type { AllowedMenuImageContentType, SignMenuImageDto } from './dto/uploads.dto.js';

const CONTENT_TYPE_TO_EXT: Record<AllowedMenuImageContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const PRESIGN_EXPIRY_SECONDS = 300; // 5 minutes

export interface SignedUploadResponse {
  uploadUrl: string;
  key: string;
}

@Injectable()
export class UploadsService {
  private readonly s3Client: S3Client;
  private readonly bucket: string;

  constructor(private readonly auditService: AuditService) {
    const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
    this.bucket = process.env.S3_BUCKET?.trim() || 'menu-images';

    this.s3Client = new S3Client({
      region: process.env.S3_REGION?.trim() || 'ap-south-1',
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY?.trim() || 'minioadmin',
        secretAccessKey: process.env.S3_SECRET_KEY?.trim() || 'minioadmin',
      },
    });
  }

  async signMenuImageUpload(
    user: AuthenticatedUser,
    dto: SignMenuImageDto,
    ip: string,
  ): Promise<SignedUploadResponse> {
    const ext = CONTENT_TYPE_TO_EXT[dto.contentType];
    const key = `${user.tenantId}/menu/${randomUUID()}.${ext}`;

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: dto.contentType,
      ContentLength: dto.sizeBytes,
    });

    const uploadUrl = await getSignedUrl(this.s3Client, command, {
      expiresIn: PRESIGN_EXPIRY_SECONDS,
    });

    await this.auditService.record({
      tenantId: user.tenantId,
      userId: user.userId,
      action: 'MENU_IMAGE_UPLOAD_SIGNED',
      entityType: 'menu_image',
      entityId: null,
      metadata: {
        key,
        contentType: dto.contentType,
        sizeBytes: dto.sizeBytes,
      },
      ip,
    });

    return { uploadUrl, key };
  }
}
