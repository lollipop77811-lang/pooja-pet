import { Global, Module } from '@nestjs/common';
import { ConsoleEmailSender } from './console-email-sender.js';
import { EMAIL_SENDER } from './email-sender.interface.js';
import { ResendEmailSender } from './resend-email-sender.js';
import { TransactionalEmailService } from './transactional-email.service.js';

@Global()
@Module({
  providers: [
    ConsoleEmailSender,
    ResendEmailSender,
    {
      provide: EMAIL_SENDER,
      inject: [ConsoleEmailSender, ResendEmailSender],
      useFactory: (
        consoleSender: ConsoleEmailSender,
        resendSender: ResendEmailSender,
      ) => {
        const provider = (process.env.EMAIL_PROVIDER || 'console').toLowerCase();
        return provider === 'resend' ? resendSender : consoleSender;
      },
    },
    TransactionalEmailService,
  ],
  exports: [EMAIL_SENDER, TransactionalEmailService],
})
export class MessagingModule {}
