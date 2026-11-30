import { SetMetadata } from '@nestjs/common';

export const IS_AUTHENTICATED_ONLY_KEY = 'isAuthenticatedOnly';
export const Authenticated = () => SetMetadata(IS_AUTHENTICATED_ONLY_KEY, true);
