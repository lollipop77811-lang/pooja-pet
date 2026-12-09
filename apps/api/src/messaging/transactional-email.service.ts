import { Inject, Injectable } from '@nestjs/common';
import {
  EMAIL_SENDER,
  type EmailSender,
} from './email-sender.interface.js';
import {
  renderDailyLowStockEmail,
  renderDayCloseSummaryEmail,
  renderPaymentFailedEmail,
  renderPaymentReceivedEmail,
  renderTrialEndingEmail,
  renderWelcomeEmail,
} from './email-templates.js';

@Injectable()
export class TransactionalEmailService {
  constructor(
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
  ) {}

  async sendWelcome(
    to: string,
    params: Parameters<typeof renderWelcomeEmail>[0],
  ) {
    const rendered = renderWelcomeEmail(params);
    await this.emailSender.sendEmail({ to, ...rendered });
  }

  async sendTrialEnding(
    to: string,
    params: Parameters<typeof renderTrialEndingEmail>[0],
  ) {
    const rendered = renderTrialEndingEmail(params);
    await this.emailSender.sendEmail({ to, ...rendered });
  }

  async sendPaymentFailed(
    to: string,
    params: Parameters<typeof renderPaymentFailedEmail>[0],
  ) {
    const rendered = renderPaymentFailedEmail(params);
    await this.emailSender.sendEmail({ to, ...rendered });
  }

  async sendPaymentReceived(
    to: string,
    params: Parameters<typeof renderPaymentReceivedEmail>[0] & {
      pdfBuffer?: Buffer;
    },
  ) {
    const rendered = renderPaymentReceivedEmail(params);
    await this.emailSender.sendEmail({
      to,
      ...rendered,
      ...(params.pdfBuffer
        ? {
            attachments: [
              {
                filename: `invoice-${params.invoiceNumber}.pdf`,
                contentBase64: params.pdfBuffer.toString('base64'),
                contentType: 'application/pdf',
              },
            ],
          }
        : {}),
    });
  }

  async sendDailyLowStock(
    to: string,
    params: Parameters<typeof renderDailyLowStockEmail>[0],
  ) {
    const rendered = renderDailyLowStockEmail(params);
    await this.emailSender.sendEmail({ to, ...rendered });
  }

  async sendDayCloseSummary(
    to: string,
    params: Parameters<typeof renderDayCloseSummaryEmail>[0],
  ) {
    const rendered = renderDayCloseSummaryEmail(params);
    await this.emailSender.sendEmail({ to, ...rendered });
  }
}
