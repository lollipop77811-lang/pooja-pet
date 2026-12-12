import { Injectable, Logger } from '@nestjs/common';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';

export type OperationalAlertSeverity = 'CRITICAL' | 'WARNING';

export interface OperationalAlert {
  key: string;
  severity: OperationalAlertSeverity;
  message: string;
  count: number;
}

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(private readonly ownerPrisma: PrismaMigrateService) {}

  async evaluateOperationalAlerts(now: Date = new Date()): Promise<OperationalAlert[]> {
    const alerts: OperationalAlert[] = [];

    // 1. Outbox / stock events FAILED
    const outboxFailed = await this.ownerPrisma.outboxEvent.count({
      where: { status: 'FAILED' },
    });
    if (outboxFailed > 0) {
      alerts.push({
        key: 'OUTBOX_FAILED',
        severity: 'CRITICAL',
        count: outboxFailed,
        message: `${outboxFailed} outbox/stock event(s) in FAILED state`,
      });
    }

    // 2. Razorpay webhook failures
    const webhookFailed = await this.ownerPrisma.razorpayEvent.count({
      where: { error: { not: null } },
    });
    if (webhookFailed > 0) {
      alerts.push({
        key: 'RAZORPAY_WEBHOOK_FAILED',
        severity: 'CRITICAL',
        count: webhookFailed,
        message: `${webhookFailed} Razorpay webhook event(s) failed`,
      });
    }

    // 3. Print jobs failing in the last hour
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const printFailed = await this.ownerPrisma.printJob.count({
      where: { status: 'FAILED', createdAt: { gte: oneHourAgo } },
    });
    if (printFailed > 0) {
      alerts.push({
        key: 'PRINT_JOBS_FAILED',
        severity: 'WARNING',
        count: printFailed,
        message: `${printFailed} print job(s) failed in the last hour`,
      });
    }

    // 4. POS devices not syncing > 2 hours during business hours (08:00-23:59 IST)
    const istHour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
    if (istHour >= 8 && istHour <= 23) {
      const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
      const staleDevices = await this.ownerPrisma.posDevice.count({
        where: {
          revokedAt: null,
          OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: twoHoursAgo } }],
        },
      });
      if (staleDevices > 0) {
        alerts.push({
          key: 'DEVICE_SYNC_STALE',
          severity: 'WARNING',
          count: staleDevices,
          message: `${staleDevices} active POS device(s) have not synced in > 2 hours`,
        });
      }
    }

    return alerts;
  }

  async notifyDevelopers(alerts: OperationalAlert[]): Promise<void> {
    if (alerts.length === 0) return;

    const webhookUrl = process.env.ALERT_WEBHOOK_URL;
    const emails = (process.env.ALERT_EMAILS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const phones = (process.env.ALERT_PHONES || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      service: 'pooja-pos-api',
      environment: process.env.NODE_ENV || 'development',
      timestamp: new Date().toISOString(),
      targets: { emails, phoneCount: phones.length },
      alerts,
    };

    if (webhookUrl) {
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        this.logger.error(
          `Failed to dispatch alert webhook: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else {
      this.logger.warn(`[ALERT] ${JSON.stringify(payload)}`);
    }
  }
}
