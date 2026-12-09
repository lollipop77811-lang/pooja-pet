import { Inject, Injectable, Logger } from '@nestjs/common';
import { RateLimiterService } from '../auth/rate-limiter.service.js';
import {
  EMAIL_SENDER,
  type EmailSender,
} from '../messaging/email-sender.interface.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { CreateLeadDto } from './dto/leads.dto.js';

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly rateLimiter: RateLimiterService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
  ) {}

  async createLead(dto: CreateLeadDto, ip: string) {
    // Silent drop for spam bots filling the hidden honeypot field.
    if (dto.website && dto.website.trim().length > 0) {
      return {
        ok: true,
        id: null,
        message: 'Thank you! Our team will contact you shortly.',
      };
    }

    const phone = dto.phone.trim();
    await this.rateLimiter.checkLeadRateLimit(phone, ip);

    const lead = await this.ownerPrisma.lead.create({
      data: {
        name: dto.name.trim(),
        phone,
        businessName: dto.businessName.trim(),
        city: dto.city.trim(),
        businessType: dto.businessType,
        outlets: dto.outlets,
        preferredTime: dto.preferredTime?.trim() || null,
        utmSource: dto.utmSource?.trim() || null,
        utmMedium: dto.utmMedium?.trim() || null,
        utmCampaign: dto.utmCampaign?.trim() || null,
        utmTerm: dto.utmTerm?.trim() || null,
        utmContent: dto.utmContent?.trim() || null,
        ipAddress: ip,
      },
    });

    const salesEmail =
      process.env.SALES_EMAIL ||
      process.env.SUPPORT_EMAIL ||
      'sales@poojapos.local';

    try {
      await this.emailSender.sendEmail({
        to: salesEmail,
        subject: `New demo request: ${lead.businessName} (${lead.city})`,
        text: [
          `Name: ${lead.name}`,
          `Phone: ${lead.phone}`,
          `Business: ${lead.businessName}`,
          `City: ${lead.city}`,
          `Type: ${lead.businessType}`,
          `Outlets: ${lead.outlets}`,
          `Preferred time: ${lead.preferredTime ?? 'Any'}`,
          `UTM: ${[lead.utmSource, lead.utmMedium, lead.utmCampaign].filter(Boolean).join(' / ') || 'None'}`,
        ].join('\n'),
        html: `<h2>New demo request</h2>
          <ul>
            <li><strong>Name:</strong> ${this.escapeHtml(lead.name)}</li>
            <li><strong>Phone:</strong> ${this.escapeHtml(lead.phone)}</li>
            <li><strong>Business:</strong> ${this.escapeHtml(lead.businessName)}</li>
            <li><strong>City:</strong> ${this.escapeHtml(lead.city)}</li>
            <li><strong>Type:</strong> ${this.escapeHtml(lead.businessType)}</li>
            <li><strong>Outlets:</strong> ${lead.outlets}</li>
            <li><strong>Preferred time:</strong> ${this.escapeHtml(lead.preferredTime ?? 'Any')}</li>
            <li><strong>UTM:</strong> ${this.escapeHtml([lead.utmSource, lead.utmMedium, lead.utmCampaign].filter(Boolean).join(' / ') || 'None')}</li>
          </ul>`,
      });
    } catch (error) {
      this.logger.warn(
        `Failed to send sales notification email for lead ${lead.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return {
      ok: true,
      id: lead.id,
      message: 'Thank you! Our team will contact you shortly.',
    };
  }

  private escapeHtml(value: string): string {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }
}
