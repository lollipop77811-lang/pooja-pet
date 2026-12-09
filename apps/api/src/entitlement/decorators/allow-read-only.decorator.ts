import { SetMetadata } from '@nestjs/common';

export const ALLOW_READ_ONLY_KEY = 'allow_read_only';

export const AllowReadOnly = () => SetMetadata(ALLOW_READ_ONLY_KEY, true);
