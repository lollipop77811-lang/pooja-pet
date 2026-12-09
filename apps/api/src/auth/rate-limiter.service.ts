import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

const RATE_LIMIT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
return current
`;

interface PinLockoutState {
  count: number;
  lockedUntil: number | null;
}

@Injectable()
export class RateLimiterService {
  private readonly phoneMax: number;
  private readonly ipMax: number;
  private readonly windowSeconds: number;
  private readonly pinIpMax: number;
  private readonly adminEmailMax: number;
  private readonly adminIpMax: number;
  private readonly pinMaxFailures = 5;
  private readonly pinLockoutMs = 15 * 60 * 1000;
  private readonly pinLockoutSec = 15 * 60;

  constructor(private readonly redis: RedisService) {
    this.phoneMax = Number(process.env.OTP_RATE_LIMIT_PHONE_MAX ?? 5);
    this.ipMax = Number(process.env.OTP_RATE_LIMIT_IP_MAX ?? 20);
    this.windowSeconds = Number(process.env.OTP_RATE_LIMIT_WINDOW_SEC ?? 900);
    this.pinIpMax = Number(process.env.PIN_RATE_LIMIT_IP_MAX ?? 30);
    this.adminEmailMax = Number(process.env.ADMIN_LOGIN_RATE_LIMIT_EMAIL_MAX ?? 5);
    this.adminIpMax = Number(process.env.ADMIN_LOGIN_RATE_LIMIT_IP_MAX ?? 20);
  }

  async checkOtpRateLimit(phone: string, ip: string): Promise<void> {
    await this.consumeLimit(`ratelimit:otp:phone:${phone}`, this.phoneMax, this.windowSeconds);
    await this.consumeLimit(`ratelimit:otp:ip:${ip}`, this.ipMax, this.windowSeconds);
  }

  async checkAdminLoginRateLimit(email: string, ip: string): Promise<void> {
    await this.consumeLimit(
      `ratelimit:admin:email:${email.trim().toLowerCase()}`,
      this.adminEmailMax,
      this.windowSeconds,
    );
    await this.consumeLimit(`ratelimit:admin:ip:${ip}`, this.adminIpMax, this.windowSeconds);
  }

  async checkPinLoginIpRateLimit(ip: string): Promise<void> {
    await this.consumeLimit(`ratelimit:pin:ip:${ip}`, this.pinIpMax, this.windowSeconds);
  }

  async checkLeadRateLimit(phone: string, ip: string): Promise<void> {
    const leadIpMax = Number(process.env.LEAD_RATE_LIMIT_IP_MAX ?? 5);
    const leadPhoneMax = Number(process.env.LEAD_RATE_LIMIT_PHONE_MAX ?? 3);
    await this.consumeLimit(`ratelimit:lead:ip:${ip}`, leadIpMax, this.windowSeconds);
    await this.consumeLimit(`ratelimit:lead:phone:${phone}`, leadPhoneMax, this.windowSeconds);
  }

  async isPinLocked(tenantId: string, userId: string): Promise<boolean> {
    const key = this.pinLockoutKey(tenantId, userId);
    const raw = await this.redis.get(key);
    if (!raw) {
      return false;
    }

    const state = JSON.parse(raw) as PinLockoutState;
    if (state.lockedUntil === null) {
      return false;
    }

    if (Date.now() < state.lockedUntil) {
      return true;
    }

    await this.redis.del(key);
    return false;
  }

  async recordPinFailure(tenantId: string, userId: string): Promise<{ count: number; locked: boolean }> {
    const key = this.pinLockoutKey(tenantId, userId);
    const raw = await this.redis.get(key);
    const now = Date.now();

    let currentCount = 0;
    if (raw) {
      const state = JSON.parse(raw) as PinLockoutState;
      if (state.lockedUntil === null || now < state.lockedUntil) {
        currentCount = state.count;
      }
    }

    const nextCount = currentCount + 1;
    const lockedUntil = nextCount >= this.pinMaxFailures ? now + this.pinLockoutMs : null;

    await this.redis.set(
      key,
      JSON.stringify({ count: nextCount, lockedUntil } satisfies PinLockoutState),
      'EX',
      this.pinLockoutSec,
    );

    return { count: nextCount, locked: lockedUntil !== null };
  }

  async clearPinFailures(tenantId: string, userId: string): Promise<void> {
    await this.redis.del(this.pinLockoutKey(tenantId, userId));
  }

  private pinLockoutKey(tenantId: string, userId: string): string {
    return `pin:lockout:${tenantId}:${userId}`;
  }

  private async consumeLimit(key: string, maxRequests: number, windowSeconds: number): Promise<void> {
    const count = Number(await this.redis.eval(RATE_LIMIT_LUA, 1, key, windowSeconds));
    if (count > maxRequests) {
      throw new HttpException(
        'Too many requests. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
