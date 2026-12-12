import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export interface AuthenticatedUser {
  userId: string;
  tenantId: string;
  role: string;
  permissions: string[];
  outletId?: string;
  deviceId?: string;
  impersonatedBy?: string;
  impersonatedByName?: string;
  impersonationMode?: 'READ_ONLY' | 'FULL';
  impersonationReason?: string;
  impersonationExpiresAt?: string;
}

export interface RequestWithUser extends Request {
  user?: AuthenticatedUser;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest<RequestWithUser>();
    if (!request.user) {
      throw new Error('AuthenticatedUser not attached to request');
    }
    return request.user;
  },
);
