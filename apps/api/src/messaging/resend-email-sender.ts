import { Injectable, Logger } from '@nestjs/common';
import type { EmailMessage, EmailSender } from './email-sender.interface.js';

@Injectable()
export class ResendEmailSender implements EmailSender {
  private readonly logger = new Logger(ResendEmailSender.name);

  async sendEmail(message: EmailMessage): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY || '';
    const from = process.env.EMAIL_FROM || 'Pooja POS <noreply@poojapos.in>';

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.attachments && message.attachments.length > 0
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                content: a.contentBase64,
              })),
            }
          : {}),
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      this.logger.error(`Resend email failed (${res.status}): ${errText}`);
      throw new Error(`Resend email failed (${res.status})`);
    }
  }
}
