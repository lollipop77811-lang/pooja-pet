import { Global, Module } from '@nestjs/common';
import { EntitlementService } from './entitlement.service.js';
import { ModuleGuard } from './guards/module.guard.js';
import { ReadOnlyGuard } from './guards/read-only.guard.js';

@Global()
@Module({
  providers: [EntitlementService, ModuleGuard, ReadOnlyGuard],
  exports: [EntitlementService, ModuleGuard, ReadOnlyGuard],
})
export class EntitlementModule {}
