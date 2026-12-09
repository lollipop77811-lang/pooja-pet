import { Injectable, Logger } from '@nestjs/common';
import type { OtpSender } from './otp-sender.interface.js';

@Injectable()
export class SmsOtpSender implements OtpSender {
  private readonly logger = new Logger(SmsOtpSender.name);

  async sendOtp(
    phone: string,
    otp: string,
    purpose: 'SIGNUP' | 'LOGIN',
  ): Promise<void> {
    const provider = (process.env.OTP_PROVIDER || 'msg91').toLowerCase();
    const authKey = process.env.MSG91_AUTH_KEY || '';
    const sender = process.env.MSG91_SENDER_ID || 'POOJAP';
    const templateId = process.env.MSG91_DLT_TEMPLATE_ID || '';
    const mobile = phone.replace(/^\+/, '');

    if (provider === 'whatsapp') {
      const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER || '';
      const waTemplate = process.env.MSG91_WHATSAPP_TEMPLATE_NAME || 'otp_auth';
      const res = await fetch(
        'https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/',
        {
          method: 'POST',
          headers: {
            authkey: authKey,
            'Content-Type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            integrated_number: integratedNumber,
            content_type: 'template',
            payload: {
              messaging_product: 'whatsapp',
              type: 'template',
              template: {
                name: waTemplate,
                language: { code: 'en', policy: 'deterministic' },
                to_and_components: [
                  {
                    to: [mobile],
                    components: {
                      body_1: { type: 'text', value: otp },
                    },
                  },
                ],
              },
            },
          }),
        },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        this.logger.error(`WhatsApp OTP failed (${res.status}): ${text}`);
        throw new Error(`WhatsApp OTP failed (${res.status})`);
      }
      return;
    }

    // Default: MSG91 DLT SMS Flow API v5
    const res = await fetch('https://control.msg91.com/api/v5/flow/', {
      method: 'POST',
      headers: {
        Authkey: authKey,
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        template_id: templateId,
        sender,
        short_url: '0',
        mobiles: mobile,
        VAR1: otp,
        VAR2: purpose,
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      this.logger.error(`MSG91 SMS OTP failed (${res.status}): ${text}`);
      throw new Error(`SMS OTP failed (${res.status})`);
    }
  }
}
