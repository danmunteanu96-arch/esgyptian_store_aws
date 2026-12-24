import {
  createParamDecorator,
  ForbiddenException,
  type ExecutionContext,
} from '@nestjs/common';
import type { AwsRequest } from '../aws-context.js';

export const IamOwner = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const ownerId = context.switchToHttp().getRequest<AwsRequest>().ownerId;
    if (!ownerId) throw new ForbiddenException();
    return ownerId;
  },
);
