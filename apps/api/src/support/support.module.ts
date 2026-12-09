import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { EmailSupportProvider } from './email-support.provider.js';
import { FreshdeskSupportProvider } from './freshdesk-support.provider.js';
import { SUPPORT_PROVIDER } from './support-provider.interface.js';
import { SupportController } from './support.controller.js';
import { SupportService } from './support.service.js';

@Module({
  imports: [AuditModule],
  controllers: [SupportController],
  providers: [
    EmailSupportProvider,
    FreshdeskSupportProvider,
    {
      provide: SUPPORT_PROVIDER,
      inject: [EmailSupportProvider, FreshdeskSupportProvider],
      useFactory: (
        emailProvider: EmailSupportProvider,
        freshdeskProvider: FreshdeskSupportProvider,
      ) => {
        const provider = (process.env.SUPPORT_PROVIDER || 'email').toLowerCase();
        return provider === 'freshdesk' ? freshdeskProvider : emailProvider;
      },
    },
    SupportService,
  ],
  exports: [SupportService],
})
export class SupportModule {}
