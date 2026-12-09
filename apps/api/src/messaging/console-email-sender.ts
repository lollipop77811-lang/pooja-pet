import { Injectable, Logger } from '@nestjs/common';
import type { EmailMessage, EmailSender } from './email-sender.interface.js';

@Injectable()
export class ConsoleEmailSender implements EmailSender {
  private readonly logger = new Logger(ConsoleEmailSender.name);

  async sendEmail(message: EmailMessage): Promise<void> {
    this.logger.log(
      `[DEV EMAIL] To=${message.to} Subject="${message.subject}" Attachments=${message.attachments?.length ?? 0}`,
    );
  }
}
