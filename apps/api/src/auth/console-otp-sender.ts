import { Injectable, Logger } from '@nestjs/common';
import type { OtpSender } from './otp-sender.interface.js';

@Injectable()
export class ConsoleOtpSender implements OtpSender {
  private readonly logger = new Logger(ConsoleOtpSender.name);

  async sendOtp(phone: string, otp: string, purpose: 'SIGNUP' | 'LOGIN'): Promise<void> {
    this.logger.log(`[DEV OTP] Purpose=${purpose} Phone=${phone} OTP=${otp}`);
  }
}
