import { SetMetadata } from '@nestjs/common';
import type { SuperAdminRole } from '@prisma/client';

export const SUPER_ADMIN_ROLES_KEY = 'super_admin_roles';

export const SuperAdminRoles = (...roles: SuperAdminRole[]) =>
  SetMetadata(SUPER_ADMIN_ROLES_KEY, roles);
