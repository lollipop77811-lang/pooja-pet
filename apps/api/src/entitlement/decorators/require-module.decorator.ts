import { SetMetadata } from '@nestjs/common';

export const REQUIRE_MODULE_KEY = 'require_module';

export const RequireModule = (moduleName: string) =>
  SetMetadata(REQUIRE_MODULE_KEY, moduleName);
