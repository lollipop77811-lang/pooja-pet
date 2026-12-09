import { Injectable, Logger } from '@nestjs/common';
import type {
  SupportProvider,
  SupportTicketDispatchPayload,
} from './support-provider.interface.js';

@Injectable()
export class FreshdeskSupportProvider implements SupportProvider {
  private readonly logger = new Logger(FreshdeskSupportProvider.name);

  async createTicket(
    payload: SupportTicketDispatchPayload,
  ): Promise<{ externalId: string }> {
    const domain = process.env.FRESHDESK_DOMAIN || '';
    const apiKey = process.env.FRESHDESK_API_KEY || '';
    if (!domain || !apiKey) {
      throw new Error('FRESHDESK_DOMAIN and FRESHDESK_API_KEY must be set');
    }

    const auth = Buffer.from(`${apiKey}:X`).toString('base64');
    const description = [
      `<p>${payload.message}</p>`,
      `<hr/>`,
      `<p><strong>Tenant:</strong> ${payload.tenantName} (${payload.tenantId})</p>`,
      `<p><strong>User:</strong> ${payload.userName} (${payload.role})</p>`,
      `<p><strong>Outlet:</strong> ${payload.outletName ?? 'N/A'} (${payload.outletCode ?? 'N/A'})</p>`,
      `<p><strong>App:</strong> ${payload.app ?? 'unknown'} v${payload.appVersion ?? 'unknown'} | Page: ${payload.currentPage ?? 'unknown'}</p>`,
    ].join('');

    const res = await fetch(`https://${domain}.freshdesk.com/api/v2/tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        subject: `[${payload.category}] ${payload.subject}`,
        description,
        email: payload.userEmail || 'noreply@poojapos.in',
        priority: 2,
        status: 2,
        source: 2,
        tags: [payload.category, payload.app ?? 'dashboard'],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      this.logger.error(`Freshdesk ticket failed (${res.status}): ${errText}`);
      throw new Error(`Freshdesk API error (${res.status})`);
    }

    const data = (await res.json()) as { id: number | string };
    return { externalId: String(data.id) };
  }
}
