import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes, randomInt } from 'crypto';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import type {
  CreatePosPairCodeDto,
  PairPosDeviceDto,
  RegisterPosDeviceDto,
} from './dto/offline-sync.dto.js';

const PAIR_CODE_TTL_SEC = 600;

@Injectable()
export class PosDevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
    private readonly invoicesService: InvoicesService,
  ) {}

  async registerDevice(
    actor: AuthenticatedUser,
    dto: RegisterPosDeviceDto,
    ip: string,
  ) {
    const rawCredential = randomBytes(24).toString('hex');
    const credentialHash = await argon2.hash(rawCredential);

    const created = await this.prisma.withTenant(actor.tenantId, async (tx) => {
      const outlet = await tx.outlet.findFirst({
        where: { id: dto.outletId, tenantId: actor.tenantId, archivedAt: null },
        select: { id: true, code: true, settings: true },
      });
      if (!outlet) {
        throw new NotFoundException('Outlet not found');
      }

      const prefix = this.invoicesService.resolveInvoicePrefix(
        outlet.settings,
        outlet.code,
      );

      let deviceCode = dto.deviceCode?.trim().toUpperCase();
      if (!deviceCode) {
        const existing = await tx.posDevice.findMany({
          where: { outletId: outlet.id },
          select: { deviceCode: true },
        });
        const used = new Set(existing.map((d) => d.deviceCode.toUpperCase()));
        for (let i = 1; i <= 99; i += 1) {
          const candidate = String(i).padStart(2, '0');
          if (!used.has(candidate)) {
            deviceCode = candidate;
            break;
          }
        }
        if (!deviceCode) {
          throw new BadRequestException('Maximum POS device codes reached for outlet');
        }
      } else {
        const dup = await tx.posDevice.findFirst({
          where: { outletId: outlet.id, deviceCode },
          select: { id: true },
        });
        if (dup) {
          throw new ConflictException(`Device code ${deviceCode} is already registered for this outlet`);
        }
      }

      const invoiceSeries = `${prefix}${deviceCode}`;
      const device = await tx.posDevice.create({
        data: {
          tenantId: actor.tenantId,
          outletId: outlet.id,
          name: dto.name.trim(),
          deviceCode,
          invoiceSeries,
          credentialHash,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'POS_DEVICE_REGISTERED',
        entityType: 'pos_device',
        entityId: device.id,
        metadata: {
          outletId: outlet.id,
          deviceCode: device.deviceCode,
          invoiceSeries: device.invoiceSeries,
        },
        ip,
      });

      return device;
    });

    return {
      id: created.id,
      outletId: created.outletId,
      name: created.name,
      deviceCode: created.deviceCode,
      invoiceSeries: created.invoiceSeries,
      deviceCredential: rawCredential,
      lastInvoiceNoByFy: created.lastInvoiceNoByFy,
    };
  }

  async createPairCode(actor: AuthenticatedUser, dto: CreatePosPairCodeDto) {
    await this.prisma.withTenant(actor.tenantId, async (tx) => {
      const outlet = await tx.outlet.findFirst({
        where: { id: dto.outletId, tenantId: actor.tenantId, archivedAt: null },
        select: { id: true },
      });
      if (!outlet) {
        throw new NotFoundException('Outlet not found');
      }
    });

    const code = String(randomInt(100_000, 999_999));
    await this.redis.set(
      `pos_device_pair:${code}`,
      JSON.stringify({
        tenantId: actor.tenantId,
        outletId: dto.outletId,
        createdBy: actor.userId,
      }),
      'EX',
      PAIR_CODE_TTL_SEC,
    );

    return { code, expiresInSeconds: PAIR_CODE_TTL_SEC };
  }

  async pairDevice(dto: PairPosDeviceDto, ip: string) {
    const raw = await this.redis.get(`pos_device_pair:${dto.code}`);
    if (!raw) {
      throw new BadRequestException('Invalid or expired pairing code');
    }
    const parsed = JSON.parse(raw) as {
      tenantId: string;
      outletId: string;
      createdBy: string;
    };
    await this.redis.del(`pos_device_pair:${dto.code}`);

    return this.registerDevice(
      {
        userId: parsed.createdBy,
        tenantId: parsed.tenantId,
        role: 'Owner',
        permissions: ['settings.manage'],
      },
      {
        outletId: parsed.outletId,
        name: dto.name,
        deviceCode: dto.deviceCode,
      },
      ip,
    );
  }

  async listDevices(actor: AuthenticatedUser, outletId: string) {
    return this.prisma.withTenant(actor.tenantId, (tx) =>
      tx.posDevice.findMany({
        where: { tenantId: actor.tenantId, outletId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          outletId: true,
          name: true,
          deviceCode: true,
          invoiceSeries: true,
          lastSyncedAt: true,
          lastInvoiceNoByFy: true,
          revokedAt: true,
          createdAt: true,
        },
      }),
    );
  }

  async revokeDevice(actor: AuthenticatedUser, deviceId: string, ip: string) {
    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const existing = await tx.posDevice.findFirst({
        where: { id: deviceId, tenantId: actor.tenantId },
      });
      if (!existing) {
        throw new NotFoundException('POS device not found');
      }
      const updated = await tx.posDevice.update({
        where: { id: deviceId },
        data: { revokedAt: new Date() },
        select: {
          id: true,
          outletId: true,
          name: true,
          deviceCode: true,
          revokedAt: true,
        },
      });
      await this.auditService.record({
        tx,
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'POS_DEVICE_REVOKED',
        entityType: 'pos_device',
        entityId: deviceId,
        metadata: { outletId: existing.outletId, deviceCode: existing.deviceCode },
        ip,
      });
      return updated;
    });
  }
}
