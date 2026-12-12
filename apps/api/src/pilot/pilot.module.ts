import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PilotController } from './pilot.controller.js';
import { PilotService } from './pilot.service.js';

@Module({
  imports: [PrismaModule, AuditModule, MessagingModule],
  controllers: [PilotController],
  providers: [PilotService],
  exports: [PilotService],
})
export class PilotModule {}
