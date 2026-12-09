import type { SuperAdminRole, TenantStatus } from '@prisma/client';
import type { Request } from 'express';

export const SUPER_ADMIN_JWT_AUDIENCE = 'super-admin';
export const ADMIN_IDLE_TIMEOUT_SECONDS = 30 * 60;

export interface SuperAdminJwtPayload {
  sub: string;
  adminId: string;
  email: string;
  role?: SuperAdminRole;
  jti?: string;
  tokenType: 'super_admin' | 'super_admin_totp_challenge';
  aud?: string | string[];
}

export interface AuthenticatedSuperAdmin {
  adminId: string;
  email: string;
  role: SuperAdminRole;
  jti?: string;
}

export type RequestWithSuperAdmin = Request & {
  superAdmin?: AuthenticatedSuperAdmin;
};

export interface AdminLoginResponse {
  requiresTotp?: boolean;
  challengeToken?: string;
  accessToken?: string;
  admin: {
    id: string;
    email: string;
    role: SuperAdminRole;
    totpEnabled: boolean;
  };
}

export interface AdminTenantItem {
  id: string;
  name: string;
  status: TenantStatus;
  plan: {
    code: string;
    name: string;
  } | null;
  outletCount: number;
  ownerPhone: string | null;
  createdAt: Date;
}

export interface PaginatedAdminTenantsResponse {
  items: AdminTenantItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export function getSuperAdminJwtSecret(): string {
  const secret = process.env.SUPER_ADMIN_JWT_SECRET;
  if (!secret || secret.trim().length === 0) {
    throw new Error('SUPER_ADMIN_JWT_SECRET environment variable is required');
  }
  return secret;
}
