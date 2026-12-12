import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ActivationEventType, OtpPurpose } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomInt, randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service.js';
import { TransactionalEmailService } from '../messaging/transactional-email.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { seedTenantMenuDefaults } from '../prisma/tenant-menu-defaults.js';
import { RedisService } from '../redis/redis.service.js';
import type {
  LoginRequestDto,
  PinLoginDto,
  RefreshTokenDto,
  SignupDto,
  VerifyOtpDto,
} from './dto/auth.dto.js';
import { OTP_SENDER, type OtpSender } from './otp-sender.interface.js';
import { RateLimiterService } from './rate-limiter.service.js';
import { SYSTEM_ROLE_PERMISSIONS } from './rbac.constants.js';

export interface JwtPayload {
  sub: string;
  userId: string;
  tenantId: string;
  role: string;
  outletId?: string;
  deviceId?: string;
}

export interface AuthTokensResponse {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    tenantId: string;
    role: string;
  };
}

export interface PinLoginResponse {
  accessToken: string;
  user: {
    id: string;
    name: string;
    username: string;
    tenantId: string;
    role: string;
    outletId: string;
    deviceId?: string;
  };
}

interface LookupOutletRow {
  outlet_id: string;
  tenant_id: string;
}

const GENERIC_PIN_LOGIN_ERROR = 'Invalid outlet code, username, or PIN';

interface PendingSignupPayload {
  businessName: string;
  ownerName: string;
  email: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
}

interface LookupUserRow {
  user_id: string;
  tenant_id: string;
  status: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuthService {
  private readonly otpTtlMs = 5 * 60 * 1000; // 5 minutes
  private readonly maxOtpAttempts = 5;
  private readonly trialDays = 14;
  private readonly refreshTtlMs = 30 * 24 * 60 * 60 * 1000; // 30 days
  private readonly signupPayloadTtlSec = 10 * 60; // 10 minutes

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly redis: RedisService,
    private readonly rateLimiter: RateLimiterService,
    private readonly auditService: AuditService,
    @Inject(OTP_SENDER) private readonly otpSender: OtpSender,
    @Optional() private readonly transactionalEmail?: TransactionalEmailService,
  ) {}

  async requestSignup(dto: SignupDto, ip: string): Promise<{ message: string }> {
    const phone = dto.phone.trim();
    await this.rateLimiter.checkOtpRateLimit(phone, ip);

    const existingUser = await this.lookupLoginUserByPhone(phone);
    if (existingUser) {
      throw new ConflictException('Phone number is already registered');
    }

    const otp = this.generateOtp();
    const codeHash = await argon2.hash(otp);
    const expiresAt = new Date(Date.now() + this.otpTtlMs);

    const pendingPayload: PendingSignupPayload = {
      businessName: dto.businessName.trim(),
      ownerName: dto.ownerName.trim(),
      email: dto.email ? dto.email.trim().toLowerCase() : null,
      utmSource: dto.utmSource?.trim() || null,
      utmMedium: dto.utmMedium?.trim() || null,
      utmCampaign: dto.utmCampaign?.trim() || null,
      utmTerm: dto.utmTerm?.trim() || null,
      utmContent: dto.utmContent?.trim() || null,
    };

    await this.redis.set(
      this.signupPayloadKey(phone),
      JSON.stringify(pendingPayload),
      'EX',
      this.signupPayloadTtlSec,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.otpCode.updateMany({
        where: { target: phone, purpose: OtpPurpose.SIGNUP, consumedAt: null },
        data: { consumedAt: new Date() },
      });

      await tx.otpCode.create({
        data: {
          target: phone,
          codeHash,
          purpose: OtpPurpose.SIGNUP,
          expiresAt,
        },
      });
    });

    await this.otpSender.sendOtp(phone, otp, 'SIGNUP');

    return { message: 'OTP sent successfully' };
  }

  async verifySignup(dto: VerifyOtpDto, ip: string): Promise<AuthTokensResponse> {
    const phone = dto.phone.trim();
    await this.verifyAndConsumeOtp(phone, dto.otp, OtpPurpose.SIGNUP);

    const rawPayload = await this.redis.get(this.signupPayloadKey(phone));
    if (!rawPayload) {
      throw new BadRequestException('Signup session expired. Please request a new OTP.');
    }

    const pending = JSON.parse(rawPayload) as PendingSignupPayload;

    const existingUser = await this.lookupLoginUserByPhone(phone);
    if (existingUser) {
      throw new ConflictException('Phone number is already registered');
    }

    const trialPlan = await this.prisma.plan.findUnique({
      where: { code: 'trial' },
    });
    if (!trialPlan) {
      throw new InternalServerErrorException('Trial plan is not configured');
    }

    const tenantId = randomUUID();
    const trialEndsAt = new Date(Date.now() + this.trialDays * 24 * 60 * 60 * 1000);
    const rawRefreshToken = this.generateRawRefreshToken(tenantId);
    const refreshTokenHash = this.hashRefreshToken(rawRefreshToken);
    const refreshExpiresAt = new Date(Date.now() + this.refreshTtlMs);

    const result = await this.prisma.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          id: tenantId,
          name: pending.businessName,
          status: 'TRIAL',
          planId: trialPlan.id,
          trialEndsAt,
          utmSource: pending.utmSource ?? null,
          utmMedium: pending.utmMedium ?? null,
          utmCampaign: pending.utmCampaign ?? null,
          utmTerm: pending.utmTerm ?? null,
          utmContent: pending.utmContent ?? null,
          onboarding: {},
        },
      });

      const permissions = await tx.permission.findMany();
      const permMap = new Map(permissions.map((p) => [p.code, p.id]));
      const rolePermRows: Array<{ roleId: string; permissionId: string }> = [];

      let ownerRoleId = '';
      let ownerRoleName = 'Owner';

      for (const [roleName, permCodes] of Object.entries(SYSTEM_ROLE_PERMISSIONS)) {
        const createdRole = await tx.role.create({
          data: {
            tenantId,
            name: roleName,
            isSystem: true,
          },
        });

        if (roleName === 'Owner') {
          ownerRoleId = createdRole.id;
          ownerRoleName = createdRole.name;
        }

        for (const code of permCodes) {
          const permissionId = permMap.get(code);
          if (permissionId) {
            rolePermRows.push({ roleId: createdRole.id, permissionId });
          }
        }
      }

      if (rolePermRows.length > 0) {
        await tx.rolePermission.createMany({ data: rolePermRows });
      }

      const user = await tx.appUser.create({
        data: {
          tenantId,
          name: pending.ownerName,
          phone,
          email: pending.email,
          username: phone,
          roleId: ownerRoleId,
          status: 'ACTIVE',
          lastLoginAt: new Date(),
        },
      });

      await tx.refreshToken.create({
        data: {
          tenantId,
          userId: user.id,
          tokenHash: refreshTokenHash,
          expiresAt: refreshExpiresAt,
        },
      });

      await seedTenantMenuDefaults(tx, tenantId);

      await this.auditService.record({
        tenantId,
        userId: user.id,
        action: 'AUTH_SIGNUP',
        entityType: 'tenant',
        entityId: tenant.id,
        metadata: { planCode: trialPlan.code, role: ownerRoleName, phone },
        ip,
        tx,
      });

      await this.auditService.recordActivationEvent(
        tenantId,
        ActivationEventType.SIGNUP,
        { planCode: trialPlan.code },
        tx,
      );

      return { user, roleName: ownerRoleName };
    });

    await this.redis.del(this.signupPayloadKey(phone));

    if (pending.email && this.transactionalEmail) {
      await this.transactionalEmail
        .sendWelcome(pending.email, {
          businessName: pending.businessName,
          ownerName: pending.ownerName,
          trialDays: this.trialDays,
        })
        .catch(() => undefined);
    }

    const accessToken = await this.signAccessToken({
      sub: result.user.id,
      userId: result.user.id,
      tenantId,
      role: result.roleName,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: result.user.id,
        name: result.user.name,
        phone: result.user.phone,
        email: result.user.email,
        tenantId,
        role: result.roleName,
      },
    };
  }

  async requestLogin(dto: LoginRequestDto, ip: string): Promise<{ message: string }> {
    const phone = dto.phone.trim();
    await this.rateLimiter.checkOtpRateLimit(phone, ip);

    const existingUser = await this.lookupLoginUserByPhone(phone);

    if (existingUser && existingUser.status === 'ACTIVE') {
      const otp = this.generateOtp();
      const codeHash = await argon2.hash(otp);
      const expiresAt = new Date(Date.now() + this.otpTtlMs);

      await this.prisma.$transaction(async (tx) => {
        await tx.otpCode.updateMany({
          where: { target: phone, purpose: OtpPurpose.LOGIN, consumedAt: null },
          data: { consumedAt: new Date() },
        });

        await tx.otpCode.create({
          data: {
            target: phone,
            codeHash,
            purpose: OtpPurpose.LOGIN,
            expiresAt,
          },
        });
      });

      await this.otpSender.sendOtp(phone, otp, 'LOGIN');
    }

    // Same response whether or not the phone exists to prevent enumeration
    return { message: 'If the phone number is registered, an OTP has been sent.' };
  }

  async verifyLogin(dto: VerifyOtpDto, ip: string): Promise<AuthTokensResponse> {
    const phone = dto.phone.trim();
    const userLookup = await this.lookupLoginUserByPhone(phone);

    try {
      await this.verifyAndConsumeOtp(phone, dto.otp, OtpPurpose.LOGIN);
    } catch (err) {
      if (userLookup) {
        await this.auditService.record({
          tenantId: userLookup.tenant_id,
          userId: userLookup.user_id,
          action: 'AUTH_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: userLookup.user_id,
          metadata: {
            phone,
            reason: err instanceof Error ? err.message : 'OTP verification failed',
          },
          ip,
        });
      }
      throw err;
    }

    if (!userLookup || userLookup.status !== 'ACTIVE') {
      if (userLookup) {
        await this.auditService.record({
          tenantId: userLookup.tenant_id,
          userId: userLookup.user_id,
          action: 'AUTH_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: userLookup.user_id,
          metadata: { phone, reason: 'USER_DISABLED' },
          ip,
        });
      }
      throw new UnauthorizedException('Invalid credentials');
    }

    const tenantId = userLookup.tenant_id;
    const rawRefreshToken = this.generateRawRefreshToken(tenantId);
    const refreshTokenHash = this.hashRefreshToken(rawRefreshToken);
    const refreshExpiresAt = new Date(Date.now() + this.refreshTtlMs);

    const result = await this.prisma.withTenant(tenantId, async (tx) => {
      const user = await tx.appUser.findFirst({
        where: { id: userLookup.user_id, archivedAt: null },
        include: { role: true },
      });

      if (!user || user.status !== 'ACTIVE') {
        throw new UnauthorizedException('Invalid credentials');
      }

      await tx.appUser.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });

      await tx.refreshToken.create({
        data: {
          tenantId,
          userId: user.id,
          tokenHash: refreshTokenHash,
          expiresAt: refreshExpiresAt,
        },
      });

      await seedTenantMenuDefaults(tx, tenantId);

      await this.auditService.record({
        tenantId,
        userId: user.id,
        action: 'AUTH_LOGIN_SUCCESS',
        entityType: 'app_user',
        entityId: user.id,
        metadata: { role: user.role.name, phone },
        ip,
        tx,
      });

      return { user, roleName: user.role.name };
    });

    const accessToken = await this.signAccessToken({
      sub: result.user.id,
      userId: result.user.id,
      tenantId,
      role: result.roleName,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: result.user.id,
        name: result.user.name,
        phone: result.user.phone,
        email: result.user.email,
        tenantId,
        role: result.roleName,
      },
    };
  }

  async refresh(dto: RefreshTokenDto, ip: string): Promise<AuthTokensResponse> {
    const tenantId = this.extractTenantIdFromRefreshToken(dto.refreshToken);
    const tokenHash = this.hashRefreshToken(dto.refreshToken);

    const newRawRefreshToken = this.generateRawRefreshToken(tenantId);
    const newTokenHash = this.hashRefreshToken(newRawRefreshToken);
    const newExpiresAt = new Date(Date.now() + this.refreshTtlMs);

    const outcome = await this.prisma.withTenant(tenantId, async (tx) => {
      const existing = await tx.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            include: { role: true },
          },
        },
      });

      if (!existing) {
        return { status: 'invalid' as const };
      }

      if (existing.revokedAt !== null) {
        // Reuse of a revoked refresh token: revoke all active tokens for this user and commit
        await tx.refreshToken.updateMany({
          where: { userId: existing.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return { status: 'revoked' as const };
      }

      if (existing.expiresAt.getTime() <= Date.now()) {
        return { status: 'expired' as const };
      }

      if (existing.user.status !== 'ACTIVE' || existing.user.archivedAt !== null) {
        return { status: 'disabled' as const };
      }

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });

      await tx.refreshToken.create({
        data: {
          tenantId,
          userId: existing.userId,
          tokenHash: newTokenHash,
          expiresAt: newExpiresAt,
        },
      });

      await this.auditService.record({
        tenantId,
        userId: existing.userId,
        action: 'AUTH_TOKEN_REFRESH',
        entityType: 'refresh_token',
        entityId: existing.id,
        metadata: {},
        ip,
        tx,
      });

      return {
        status: 'ok' as const,
        user: existing.user,
        roleName: existing.user.role.name,
      };
    });

    if (outcome.status === 'invalid') {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (outcome.status === 'revoked') {
      throw new UnauthorizedException('Refresh token has been revoked');
    }
    if (outcome.status === 'expired') {
      throw new UnauthorizedException('Refresh token has expired');
    }
    if (outcome.status === 'disabled') {
      throw new UnauthorizedException('Account is disabled or unavailable');
    }

    const accessToken = await this.signAccessToken({
      sub: outcome.user.id,
      userId: outcome.user.id,
      tenantId,
      role: outcome.roleName,
    });

    return {
      accessToken,
      refreshToken: newRawRefreshToken,
      user: {
        id: outcome.user.id,
        name: outcome.user.name,
        phone: outcome.user.phone,
        email: outcome.user.email,
        tenantId,
        role: outcome.roleName,
      },
    };
  }

  async logout(dto: RefreshTokenDto, ip: string): Promise<{ message: string }> {
    const tenantId = this.extractTenantIdFromRefreshToken(dto.refreshToken);
    const tokenHash = this.hashRefreshToken(dto.refreshToken);

    await this.prisma.withTenant(tenantId, async (tx) => {
      const existing = await tx.refreshToken.findUnique({
        where: { tokenHash },
      });

      if (existing && existing.revokedAt === null) {
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: new Date() },
        });

        await this.auditService.record({
          tenantId,
          userId: existing.userId,
          action: 'AUTH_LOGOUT',
          entityType: 'refresh_token',
          entityId: existing.id,
          metadata: {},
          ip,
          tx,
        });
      }
    });

    return { message: 'Logged out successfully' };
  }

  async pinLogin(dto: PinLoginDto, ip: string): Promise<PinLoginResponse> {
    await this.rateLimiter.checkPinLoginIpRateLimit(ip);

    const outletCode = dto.outletCode.trim().toUpperCase();
    const username = dto.username.trim();

    const outletLookup = await this.lookupOutletByCode(outletCode);
    if (!outletLookup) {
      throw new UnauthorizedException(GENERIC_PIN_LOGIN_ERROR);
    }

    const { outlet_id: outletId, tenant_id: tenantId } = outletLookup;

    const outcome = await this.prisma.withTenant(tenantId, async (tx) => {
      const user = await tx.appUser.findFirst({
        where: {
          tenantId,
          username,
        },
        include: {
          role: true,
        },
      });

      if (!user) {
        await this.auditService.record({
          tenantId,
          userId: null,
          action: 'AUTH_PIN_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: null,
          metadata: { outletId, outletCode, username, reason: 'USER_NOT_FOUND' },
          ip,
          tx,
        });
        return { status: 'unauthorized' as const };
      }

      if (user.archivedAt !== null || user.status !== 'ACTIVE') {
        await this.auditService.record({
          tenantId,
          userId: user.id,
          action: 'AUTH_PIN_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: user.id,
          metadata: {
            outletId,
            outletCode,
            username,
            reason: user.archivedAt !== null ? 'USER_ARCHIVED' : 'USER_DISABLED',
          },
          ip,
          tx,
        });
        return { status: 'unauthorized' as const };
      }

      const assignment = await tx.userOutlet.findUnique({
        where: {
          userId_outletId: {
            userId: user.id,
            outletId,
          },
        },
      });

      if (!assignment) {
        await this.auditService.record({
          tenantId,
          userId: user.id,
          action: 'AUTH_PIN_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: user.id,
          metadata: { outletId, outletCode, username, reason: 'OUTLET_NOT_ASSIGNED' },
          ip,
          tx,
        });
        return { status: 'unauthorized' as const };
      }

      const locked = await this.rateLimiter.isPinLocked(tenantId, user.id);
      if (locked) {
        await this.auditService.record({
          tenantId,
          userId: user.id,
          action: 'AUTH_PIN_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: user.id,
          metadata: { outletId, outletCode, username, reason: 'LOCKED' },
          ip,
          tx,
        });
        return { status: 'locked' as const };
      }

      if (!user.pinHash) {
        await this.auditService.record({
          tenantId,
          userId: user.id,
          action: 'AUTH_PIN_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: user.id,
          metadata: { outletId, outletCode, username, reason: 'PIN_NOT_SET' },
          ip,
          tx,
        });
        return { status: 'unauthorized' as const };
      }

      const isValidPin = await argon2.verify(user.pinHash, dto.pin);
      if (!isValidPin) {
        const failure = await this.rateLimiter.recordPinFailure(tenantId, user.id);
        await this.auditService.record({
          tenantId,
          userId: user.id,
          action: 'AUTH_PIN_LOGIN_FAILED',
          entityType: 'app_user',
          entityId: user.id,
          metadata: {
            outletId,
            outletCode,
            username,
            reason: 'INVALID_PIN',
            attemptCount: failure.count,
          },
          ip,
          tx,
        });
        return { status: 'unauthorized' as const };
      }

      await this.rateLimiter.clearPinFailures(tenantId, user.id);

      let verifiedDeviceId: string | undefined;
      if (dto.deviceId) {
        const device = await tx.posDevice.findFirst({
          where: {
            id: dto.deviceId,
            tenantId,
            outletId,
            revokedAt: null,
          },
          select: { id: true, credentialHash: true },
        });
        if (
          !device ||
          !dto.deviceCredential ||
          !(await argon2.verify(device.credentialHash, dto.deviceCredential))
        ) {
          await this.auditService.record({
            tenantId,
            userId: user.id,
            action: 'AUTH_PIN_LOGIN_FAILED',
            entityType: 'pos_device',
            entityId: dto.deviceId,
            metadata: { outletId, outletCode, username, reason: 'INVALID_OR_REVOKED_DEVICE' },
            ip,
            tx,
          });
          return { status: 'unauthorized' as const };
        }
        verifiedDeviceId = device.id;
      }

      await tx.appUser.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });

      await this.auditService.record({
        tenantId,
        userId: user.id,
        action: 'AUTH_PIN_LOGIN_SUCCESS',
        entityType: 'app_user',
        entityId: user.id,
        metadata: {
          outletId,
          outletCode,
          username,
          role: user.role.name,
          ...(verifiedDeviceId ? { deviceId: verifiedDeviceId } : {}),
        },
        ip,
        tx,
      });

      return {
        status: 'ok' as const,
        user,
        roleName: user.role.name,
        deviceId: verifiedDeviceId,
      };
    });

    if (outcome.status === 'locked') {
      throw new HttpException(
        'Account is temporarily locked due to too many failed PIN attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (outcome.status !== 'ok') {
      throw new UnauthorizedException(GENERIC_PIN_LOGIN_ERROR);
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: outcome.user.id,
        userId: outcome.user.id,
        tenantId,
        role: outcome.roleName,
        outletId,
        ...(outcome.deviceId ? { deviceId: outcome.deviceId } : {}),
      } satisfies JwtPayload,
      { expiresIn: '12h' },
    );

    return {
      accessToken,
      user: {
        id: outcome.user.id,
        name: outcome.user.name,
        username: outcome.user.username,
        tenantId,
        role: outcome.roleName,
        outletId,
        ...(outcome.deviceId ? { deviceId: outcome.deviceId } : {}),
      },
    };
  }

  private async verifyAndConsumeOtp(phone: string, otp: string, purpose: OtpPurpose): Promise<void> {
    const record = await this.prisma.otpCode.findFirst({
      where: {
        target: phone,
        purpose,
        consumedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      throw new UnauthorizedException('Invalid or expired OTP');
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('OTP has expired');
    }

    if (record.attempts >= this.maxOtpAttempts) {
      throw new UnauthorizedException('Maximum OTP attempts exceeded');
    }

    const isMatch = await argon2.verify(record.codeHash, otp);
    if (!isMatch) {
      const nextAttempts = record.attempts + 1;
      await this.prisma.otpCode.update({
        where: { id: record.id },
        data: {
          attempts: { increment: 1 },
          ...(nextAttempts >= this.maxOtpAttempts ? { consumedAt: new Date() } : {}),
        },
      });
      throw new UnauthorizedException('Invalid OTP');
    }

    const consumed = await this.prisma.otpCode.updateMany({
      where: {
        id: record.id,
        consumedAt: null,
        attempts: { lt: this.maxOtpAttempts },
      },
      data: { consumedAt: new Date() },
    });

    if (consumed.count === 0) {
      throw new UnauthorizedException('OTP has already been used');
    }
  }

  private async lookupLoginUserByPhone(phone: string): Promise<LookupUserRow | null> {
    const rows = await this.prisma.$queryRaw<LookupUserRow[]>`
      SELECT user_id, tenant_id, status::text AS status
      FROM public.lookup_login_user_by_phone(${phone})
    `;
    return rows[0] ?? null;
  }

  private async lookupOutletByCode(code: string): Promise<LookupOutletRow | null> {
    const rows = await this.prisma.$queryRaw<LookupOutletRow[]>`
      SELECT outlet_id, tenant_id
      FROM public.lookup_outlet_by_code(${code})
    `;
    return rows[0] ?? null;
  }

  private generateOtp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private signupPayloadKey(phone: string): string {
    return `auth:signup:${phone}`;
  }

  private generateRawRefreshToken(tenantId: string): string {
    return `${tenantId}.${randomBytes(32).toString('hex')}`;
  }

  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private extractTenantIdFromRefreshToken(token: string): string {
    const parts = token.split('.');
    if (parts.length !== 2 || !UUID_REGEX.test(parts[0]) || !parts[1]) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return parts[0];
  }

  private async signAccessToken(payload: JwtPayload): Promise<string> {
    return this.jwtService.signAsync(payload);
  }
}
