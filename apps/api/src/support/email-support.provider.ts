import { Inject, Injectable } from '@nestjs/common';
import {
  EMAIL_SENDER,
  type EmailSender,
} from '../messaging/email-sender.interface.js';
import type {
  SupportProvider,
  SupportTicketDispatchPayload,
} from './support-provider.interface.js';

@Injectable()
export class EmailSupportProvider implements SupportProvider {
  constructor(
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
  ) {}

  async createTicket(
    payload: SupportTicketDispatchPayload,
  ): Promise<{ externalId: string }> {
    const to = process.env.SUPPORT_EMAIL || 'support@poojapos.in';
    const text = [
      `Ticket ID: ${payload.ticketId}`,
      `Category: ${payload.category}`,
      `Tenant: ${payload.tenantName} (${payload.tenantId})`,
      `User: ${payload.userName} (${payload.role}, ${payload.userId})`,
      `Outlet: ${payload.outletName ?? 'N/A'} [${payload.outletCode ?? 'N/A'}]`,
      `App: ${payload.app ?? 'unknown'} v${payload.appVersion ?? 'unknown'}`,
      `Page: ${payload.currentPage ?? 'unknown'}`,
      '',
      payload.message,
    ].join('\n');

    await this.emailSender.sendEmail({
      to,
      subject: `[${payload.category}] ${payload.subject}`,
      text,
      html: `<pre>${text}</pre>`,
    });

    return { externalId: `email-${payload.ticketId}` };
  }
}
