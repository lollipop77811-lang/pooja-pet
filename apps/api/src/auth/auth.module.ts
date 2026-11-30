import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { ConsoleOtpSender } from './console-otp-sender.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { PermissionsGuard } from './guards/permissions.guard.js';
import { OTP_SENDER } from './otp-sender.interface.js';
import { PermissionsCacheService } from './permissions-cache.service.js';
import { RateLimiterService } from './rate-limiter.service.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret) {
          throw new Error('JWT_SECRET environment variable is required');
        }
        return {
          secret,
          signOptions: { expiresIn: '15m' },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    RateLimiterService,
    PermissionsCacheService,
    JwtAuthGuard,
    PermissionsGuard,
    {
      provide: OTP_SENDER,
      useClass: ConsoleOtpSender,
    },
  ],
  exports: [
    AuthService,
    JwtModule,
    RateLimiterService,
    PermissionsCacheService,
    JwtAuthGuard,
    PermissionsGuard,
  ],
})
export class AuthModule {}
