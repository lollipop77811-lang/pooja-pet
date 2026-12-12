import { Global, Module } from '@nestjs/common';
import { AlertsService } from './alerts.service.js';
import { HealthService } from './health.service.js';
import { StructuredLoggerInterceptor } from './structured-logger.interceptor.js';

@Global()
@Module({
  providers: [HealthService, AlertsService, StructuredLoggerInterceptor],
  exports: [HealthService, AlertsService, StructuredLoggerInterceptor],
})
export class ObservabilityModule {}
